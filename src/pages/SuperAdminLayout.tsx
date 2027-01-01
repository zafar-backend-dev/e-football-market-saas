import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BookOpen,
  Bot,
  CreditCard,
  ExternalLink,
  FileText,
  Images,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldBan,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  EmptyState,
  ImageWithFallback,
  Modal,
  StatCard,
  TableSkeleton,
  ToastHost,
  useToasts,
} from '../components/ui.tsx';
import { ListingImageGallery } from '../components/ImageUploader.tsx';
import SystemSettingsPanel from '../components/SystemSettingsPanel.tsx';
import { HamyonMonitoringPanel } from '../components/HamyonMonitoringPanel.tsx';
import { HamyonSettingsTab } from '../components/HamyonSettingsTab.tsx';
import ProjectKnowledgeCenter from '../components/ProjectKnowledgeCenter.tsx';
import { HelpProvider } from '../contexts/HelpContext.tsx';
import HelpButton, { ColLabel } from '../components/HelpButton.tsx';
import AiChatDrawer from '../components/AiChatDrawer.tsx';
import {
  formatDateTime,
  formatShortDate,
  formatUzs,
  LISTING_STATUS_LABEL,
  statusTextColor,
  TENANT_STATUS_LABEL,
} from '../lib/format.ts';

interface SuperClientRow {
  tenant: {
    id: number;
    slug: string;
    name: string;
    clientName: string;
    clientTelegramId: string;
    clientPhone: string | null;
    clientEmail: string | null;
    plan: string;
    status: string;
    notes: string | null;
    createdAt: string;
  };
  bot: {
    id: number;
    botName: string;
    botUsername: string;
    telegramBotId: string;
    tokenHint: string;
    status: string;
    webhookUrl: string;
    webhookActive: boolean;
    isVerifiedLive: boolean;
    lastWebhookAt: string | null;
    lastError: string | null;
  } | null;
  subscription: {
    id: number;
    plan: string;
    startsAt: string;
    endsAt: string;
    status: string;
  } | null;
  admin: {
    id: number;
    login: string;
    fullName: string;
    status: string;
    mustChangePassword: boolean;
    lastLoginAt: string | null;
  } | null;
  metrics: {
    usersCount: number;
    listingsCount: number;
    revenueUzs: number;
  };
}

const NAV_ITEMS = [
  { to: '/super-admin/dashboard', label: 'Umumiy ko‘rinish', icon: LayoutDashboard, helpKey: 'sa.nav.dashboard' },
  { to: '/super-admin/bots', label: 'Bot Constructor', icon: Bot, helpKey: 'sa.nav.bots' },
  { to: '/super-admin/clients', label: 'Client Adminlar', icon: Users, helpKey: 'sa.nav.clients' },
  { to: '/super-admin/listings', label: 'E’lonlar', icon: Layers, helpKey: 'sa.nav.listings' },
  { to: '/super-admin/hamyon', label: 'Hamyon to‘lovlari', icon: CreditCard, helpKey: 'sa.nav.hamyon' },
  { to: '/super-admin/settings', label: 'Tizim sozlamalari', icon: Settings, helpKey: 'sa.nav.settings' },
  { to: '/super-admin/templates', label: 'Global shablonlar', icon: FileText, helpKey: 'sa.nav.templates' },
  { to: '/super-admin/monitoring', label: 'Monitoring va loglar', icon: Activity, helpKey: 'sa.nav.monitoring' },
  { to: '/super-admin/knowledge', label: 'Loyiha xotirasi', icon: BookOpen, helpKey: 'sa.nav.knowledge' },
];

export default function SuperAdminLayout() {
  const { user, logout, theme, toggleTheme, authFetch, wsEvent } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { toasts, push, dismiss } = useToasts();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <HelpProvider>
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Distinct Obsidian/Indigo Super Admin Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 flex flex-col border-r border-slate-800 bg-slate-950 text-slate-200 transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5">
          <div>
            <p className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap shrink-0">
              eFootball SaaS Core
            </p>
            <p className="text-[11px] text-indigo-300">Super Admin Platforma</p>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white"
            aria-label="Menyuni yopish"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = location.pathname.startsWith(item.to);
            return (
              <div
                key={item.to}
                className={`flex items-center gap-1 rounded-lg pr-1.5 transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <Link
                  to={item.to}
                  onClick={() => setSidebarOpen(false)}
                  className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2.5 text-sm font-medium whitespace-nowrap"
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
                <HelpButton
                  contextKey={item.helpKey}
                  className={active ? 'border-indigo-400/60 bg-indigo-500/40 text-white hover:bg-indigo-500 hover:text-white' : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-indigo-400 hover:text-white'}
                />
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-white truncate">{user?.fullName}</p>
            <p className="text-slate-400 font-mono truncate">{user?.login}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/webapp"
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-900 hover:text-white whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" /> WebApp
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 text-slate-300 hover:bg-slate-900"
              aria-label="Mavzuni almashtirish"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 text-slate-300 hover:bg-rose-950 hover:text-rose-300"
              aria-label="Chiqish"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden rounded-lg p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Menyu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                {NAV_ITEMS.find((i) => location.pathname.startsWith(i.to))?.label || 'Super Admin'}
              </h1>
              <HelpButton
                contextKey={NAV_ITEMS.find((i) => location.pathname.startsWith(i.to))?.helpKey || 'sa.nav.dashboard'}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/super-admin/bots?create=1')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" /> Yangi bot qo‘shish
            </button>
            <HelpButton contextKey="sa.bots.create_btn" />
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Routes>
            <Route
              path="dashboard"
              element={<SuperDashboard authFetch={authFetch} wsSeq={wsEvent?.seq || 0} />}
            />
            <Route
              path="bots"
              element={<BotsAndTenantsView authFetch={authFetch} toast={push} />}
            />
            <Route
              path="clients"
              element={<ClientAdminsView authFetch={authFetch} toast={push} />}
            />
            <Route
              path="listings"
              element={<SuperListingsView authFetch={authFetch} wsSeq={wsEvent?.seq || 0} />}
            />
            <Route
              path="hamyon"
              element={<HamyonMonitoringPanel authFetch={authFetch} toast={push} wsSeq={wsEvent?.seq || 0} />}
            />
            <Route
              path="settings"
              element={<GlobalSettingsView authFetch={authFetch} toast={push} />}
            />
            <Route
              path="templates"
              element={<GlobalTemplatesView authFetch={authFetch} toast={push} />}
            />
            <Route
              path="monitoring"
              element={<MonitoringView authFetch={authFetch} />}
            />
            <Route
              path="knowledge"
              element={<ProjectKnowledgeCenter authFetch={authFetch} toast={push} />}
            />
            <Route
              path="*"
              element={<SuperDashboard authFetch={authFetch} wsSeq={wsEvent?.seq || 0} />}
            />
          </Routes>
        </main>
      </div>

      <ToastHost toasts={toasts} onDismiss={dismiss} />
      <AiChatDrawer />
    </div>
    </HelpProvider>
  );
}

// ==================== 1. DASHBOARD ====================
function SuperDashboard({
  authFetch,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  wsSeq: number;
}) {
  const [data, setData] = useState<{
    stats: Record<string, number>;
    health: { backend: string; database: string; paymentEngine: { configured: boolean; mode: string; endpointHost: string | null } };
    chart: Array<{ date: string; revenue: number; listings: number }>;
    recentLogs: Array<{ id: number; level: string; category: string; message: string; createdAt: string }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/v1/super-admin/dashboard');
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  if (loading) return <TableSkeleton rows={6} />;
  if (!data) return <EmptyState title="Ma’lumot yuklanmadi" description="Dashboard statistikalarini qayta yuklang." />;

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Jami tenantlar" value={data.stats['totalTenants'] ?? 0} hint={`Faol botlar: ${data.stats['activeBots'] ?? 0}`} helpKey="common.stat.overview" />
        <StatCard label="Jami foydalanuvchilar" value={data.stats['totalUsers'] ?? 0} hint={`E’lonlar: ${data.stats['totalListings'] ?? 0}`} helpKey="common.stat.overview" />
        <StatCard label="Umumiy to‘lov hajmi" value={formatUzs(data.stats['totalRevenueUzs'])} hint={`Tranzaksiyalar: ${data.stats['totalTransactions'] ?? 0}`} helpKey="common.stat.overview" />
        <StatCard label="Obunasi tugayotgan" value={data.stats['expiringSoon'] ?? 0} hint={`To‘xtatilgan botlar: ${data.stats['suspendedBots'] ?? 0}`} helpKey="common.stat.overview" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-display text-base font-semibold inline-flex items-center gap-1.5">
                <span>Oxirgi 7 kunlik platforma dinamikasi</span>
                <HelpButton
                  page="Umumiy ko‘rinish"
                  section="Statistika grafigi"
                  elementType="SECTION"
                  field="Oxirgi 7 kunlik platforma dinamikasi"
                  fieldKey="sa_dashboard_chart"
                  description="Oxirgi 7 kun ichida barcha tenant botlari bo‘yicha tasdiqlangan (PAID) to‘lovlar hajmini kunma-kun ko‘rsatadi."
                />
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Tasdiqlangan to‘lovlar (so‘m)</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.chart}>
                <defs>
                  <linearGradient id="saRev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <Tooltip formatter={(val) => formatUzs(Number(val))} />
                <Area type="monotone" dataKey="revenue" stroke="#4f46e5" strokeWidth={2} fill="url(#saRev)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold mb-4 inline-flex items-center gap-1.5">
              <span>Platforma komponentlari</span>
              <HelpButton
                page="Umumiy ko‘rinish"
                section="Tizim holati"
                elementType="SECTION"
                field="Platforma komponentlari"
                fieldKey="sa_platform_components"
                description="Markaziy backend, PostgreSQL (Cloud SQL), faol Telegram webhooklar va Hamyon API Engine joriy holatini aks ettiradi."
              />
            </h2>
            <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              <div className="flex items-center justify-between py-3">
                <dt className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <span>Markaziy Backend</span>
                  <HelpButton page="Umumiy ko‘rinish" section="Platforma komponentlari" elementType="STAT" field="Markaziy Backend" fieldKey="sa_backend_status" description="Barcha tenant botlari va panellar uchun yagona Express + WebSocket API server holati." />
                </dt>
                <dd className="font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400">Faol</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <span>PostgreSQL (Cloud SQL)</span>
                  <HelpButton page="Umumiy ko‘rinish" section="Platforma komponentlari" elementType="STAT" field="PostgreSQL (Cloud SQL)" fieldKey="sa_db_status" description="Barcha tenantlar, e’lonlar, to‘lovlar va DB-driven sozlamalar saqlanadigan asosiy ma’lumotlar bazasi." />
                </dt>
                <dd className="font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400">Ulangan</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <span>Faol webhooklar</span>
                  <HelpButton page="Umumiy ko‘rinish" section="Platforma komponentlari" elementType="STAT" field="Faol webhooklar" fieldKey="sa_active_webhooks" description="Telegram serveriga muvaffaqiyatli ulangan va real vaqtda xabar qabul qilayotgan tenant botlari soni." />
                </dt>
                <dd className="font-mono text-xs tabular-nums">{data.stats['webhooksActive'] ?? 0} / {data.stats['totalTenants'] ?? 0}</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <span>Hamyon API Engine</span>
                  <HelpButton page="Umumiy ko‘rinish" section="Platforma komponentlari" elementType="STAT" field="Hamyon API Engine" fieldKey="sa_hamyon_status" description="Avtomatik to‘lov tasdiqlash tizimi holati. Kalitlar Tizim sozlamalari → Hamyon API bo‘limida sozlanadi." />
                </dt>
                <dd className={`font-mono text-xs font-medium ${data.health.paymentEngine.configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                  {data.health.paymentEngine.configured ? 'Jonli rejim' : 'Kalit kutilmoqda'}
                </dd>
              </div>
            </dl>
          </div>
          <Link
            to="/super-admin/monitoring"
            className="mt-4 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Monitoring loglarini ochish
          </Link>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <h2 className="font-display text-base font-semibold mb-4 inline-flex items-center gap-1.5">
          <span>So‘nggi tizim hodisalari</span>
          <HelpButton
            page="Umumiy ko‘rinish"
            section="Loglar"
            elementType="SECTION"
            field="So‘nggi tizim hodisalari"
            fieldKey="sa_recent_logs"
            description="Platformadagi eng oxirgi muhim texnik hodisalar, webhook va AI ogohlantirishlari ro‘yxati."
          />
        </h2>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
          {data.recentLogs.map((log) => (
            <div key={log.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-slate-900 dark:text-slate-100">{log.message}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {log.category} · {log.level}
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                {formatDateTime(log.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ==================== 2. BOT CONSTRUCTOR & TENANTS ====================
function BotsAndTenantsView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const location = useLocation();
  const [rows, setRows] = useState<SuperClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [hamyonTarget, setHamyonTarget] = useState<{ tenantId: number; name: string } | null>(null);

  // Bot Constructor Form State
  const todayStr = new Date().toISOString().slice(0, 10);
  const nextMonthStr = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const [form, setForm] = useState({
    clientName: '',
    marketplaceName: '',
    login: '',
    password: '',
    telegramAdminId: '',
    phone: '',
    email: '',
    botToken: '',
    plan: 'PRO',
    subscriptionStart: todayStr,
    subscriptionEnd: nextMonthStr,
    notes: '',
    mustChangePassword: true,
    skipLiveTelegramCheck: true,
  });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (location.search.includes('create=1')) setCreateOpen(true);
  }, [location.search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/super-admin/clients');
      if (res.ok) {
        const d = (await res.json()) as { clients: SuperClientRow[] };
        setRows(d.clients);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await authFetch('/api/v1/super-admin/clients', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      const d = (await res.json()) as { error?: string; bot?: { botUsername?: string } };
      if (!res.ok) {
        toast(d.error || 'Bot yaratishda xatolik', 'error');
        return;
      }
      toast(`Tenant va bot (@${d.bot?.botUsername}) muvaffaqiyatli yaratildi`, 'success');
      setCreateOpen(false);
      setForm({
        ...form,
        clientName: '',
        marketplaceName: '',
        login: '',
        password: '',
        telegramAdminId: '',
        botToken: '',
        notes: '',
      });
      void load();
    } finally {
      setCreating(false);
    }
  };

  const changeTenantStatus = async (tenantId: number, status: string) => {
    const res = await authFetch(`/api/v1/super-admin/tenants/${tenantId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      toast('Bot holati yangilandi', 'success');
      void load();
    } else {
      toast('Holatni yangilab bo‘lmadi', 'error');
    }
  };

  const renewSub = async (tenantId: number) => {
    const res = await authFetch(`/api/v1/super-admin/tenants/${tenantId}/renew`, {
      method: 'POST',
      body: JSON.stringify({ days: 30 }),
    });
    if (res.ok) {
      toast('Obuna 30 kunga uzaytirildi', 'success');
      void load();
    } else {
      toast('Obunani uzaytirib bo‘lmadi', 'error');
    }
  };

  const reconnectWebhook = async (tenantId: number) => {
    const res = await authFetch(`/api/v1/super-admin/tenants/${tenantId}/reconnect-webhook`, {
      method: 'POST',
    });
    const d = (await res.json()) as {
      ok?: boolean;
      error?: string;
      botUsername?: string;
      pendingUpdateCount?: number;
      webhookUrl?: string;
    };
    if (res.ok && d.ok) {
      const pendingInfo = d.pendingUpdateCount ? ` (navbatda: ${d.pendingUpdateCount})` : '';
      toast(
        `Webhook ulandi${d.botUsername ? `: @${d.botUsername}` : ''}${pendingInfo}`,
        'success',
      );
    } else {
      toast(d.error || 'Webhook ulanmadi', 'error');
    }
    void load();
  };

  const deleteTenant = async (tenantId: number, name: string) => {
    if (!window.confirm(`"${name}" tenantini butunlay o‘chirishni tasdiqlaysizmi?`)) return;
    const res = await authFetch(`/api/v1/super-admin/tenants/${tenantId}`, { method: 'DELETE' });
    if (res.ok) {
      toast('Tenant o‘chirildi', 'success');
      void load();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold">Tenant botlari</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Har bir mijoz uchun alohida Telegram bot, shifrlangan token, webhook va Client Admin yaratiladi.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" /> Bot yaratish
          </button>
          <HelpButton contextKey="sa.bots.create_btn" />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-6"><TableSkeleton rows={4} /></div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState title="Tenantlar mavjud emas" description="Yangi Telegram bot yaratish uchun yuqoridagi tugmani bosing." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3.5"><ColLabel label="Bot / Tenant" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_bot_tenant" description="Marketplace nomi, biriktirilgan Telegram bot username va shifrlangan tokenning maskalangan ko‘rinishi." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Mijoz / Login" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_client_login" description="Tenant egasi ismi, Client Admin login nomi va uning Telegram Admin ID raqami." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Obuna" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_subscription" description="Tanlangan SaaS tarif rejasi (STARTER/PRO/ENTERPRISE) va obuna tugash sanasi." /></th>
                  <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Userlar" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_users" description="Faqat shu tenant botidan ro‘yxatdan o‘tgan foydalanuvchilar soni." /></th>
                  <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="E’lonlar" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_listings" description="Shu tenant bo‘yicha joylangan jami e’lonlar soni." /></th>
                  <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Tushum" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_revenue" description="Shu tenant botida tasdiqlangan to‘lovlarning umumiy summasi (so‘mda)." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Holat" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_status" description="Tenant va botning faollik holati hamda Telegram webhook ulanganlik ko‘rsatkichi." /></th>
                  <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Amallar" page="Bot Constructor" section="Tenantlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_col_actions" description="WebAppni ochish, obunani +30 kun uzaytirish, webhookni qayta ulash, botni to‘xtatish yoki o‘chirish tugmalari." /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.tenant.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{r.tenant.name}</p>
                      <p className="font-mono text-xs text-slate-500">
                        @{r.bot?.botUsername || '—'} · {r.bot?.tokenHint || 'token yo‘q'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="text-slate-800 dark:text-slate-200">{r.tenant.clientName}</p>
                      <p className="font-mono text-xs text-slate-500">
                        {r.admin?.login || 'biriktirilmagan'} · ID: {r.tenant.clientTelegramId}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      <p className="font-medium text-slate-700 dark:text-slate-300">{r.tenant.plan}</p>
                      <p className="font-mono text-slate-500 tabular-nums">
                        {formatShortDate(r.subscription?.endsAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums">{r.metrics.usersCount}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums">{r.metrics.listingsCount}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatUzs(r.metrics.revenueUzs)}
                    </td>
                    <td className="px-4 py-3.5 text-xs max-w-[210px]">
                      {(() => {
                        const whUrl = r.bot?.webhookUrl || '';
                        const isPreviewUrl =
                          !whUrl ||
                          whUrl.includes('ais-dev-') ||
                          whUrl.includes('localhost') ||
                          whUrl.includes('127.0.0.1') ||
                          whUrl.startsWith('http://');
                        const hasErr = Boolean(r.bot?.lastError);
                        return (
                          <>
                            <span className={`font-medium ${statusTextColor(r.tenant.status)}`}>
                              {TENANT_STATUS_LABEL[r.tenant.status] || r.tenant.status}
                            </span>
                            <p
                              className={
                                isPreviewUrl
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : hasErr
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : r.bot?.webhookActive
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-400'
                              }
                            >
                              {isPreviewUrl
                                ? 'Preview URL (ishlamaydi)'
                                : hasErr
                                  ? 'Webhook xatosi'
                                  : r.bot?.webhookActive
                                    ? 'Webhook ulangan'
                                    : 'Webhook kutilmoqda'}
                            </p>
                            {hasErr && (
                              <p
                                className="mt-0.5 truncate text-[11px] text-rose-500/90"
                                title={r.bot?.lastError || ''}
                              >
                                {r.bot?.lastError}
                              </p>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setHamyonTarget({ tenantId: r.tenant.id, name: r.tenant.name })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap"
                          title="Tenant Hamyon API sozlamalari"
                        >
                          <CreditCard className="h-3.5 w-3.5" /> Hamyon API
                        </button>
                        <Link
                          to={`/webapp/${r.tenant.slug}`}
                          className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          WebApp
                        </Link>
                        <button
                          type="button"
                          onClick={() => renewSub(r.tenant.id)}
                          className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          +30 kun
                        </button>
                        <button
                          type="button"
                          onClick={() => reconnectWebhook(r.tenant.id)}
                          className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Webhookni qayta ulash"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            changeTenantStatus(
                              r.tenant.id,
                              r.tenant.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                            )
                          }
                          className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          {r.tenant.status === 'ACTIVE' ? 'To‘xtatish' : 'Faollashtirish'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTenant(r.tenant.id, r.tenant.name)}
                          className="rounded-md border border-rose-200 dark:border-rose-900/60 p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="O‘chirish"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bot Constructor Modal */}
      <Modal
        open={createOpen}
        title="Yangi tenant va bot yaratish"
        onClose={() => setCreateOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Mijoz nomi</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Mijoz nomi" fieldKey="sa_create_client_name" description="Bot sotib olayotgan mijozning to‘liq ismi yoki brend nomi." example="Sardor Karimov" />
              </label>
              <input
                required
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                placeholder="Masalan: Sardor Karimov"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Marketplace nomi</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Marketplace nomi" fieldKey="sa_create_marketplace_name" description="WebApp va Client Admin panelda ko‘rinadigan marketplace sarlavhasi." example="Buxoro eFootball Market" />
              </label>
              <input
                required
                value={form.marketplaceName}
                onChange={(e) => setForm({ ...form, marketplaceName: e.target.value })}
                placeholder="Masalan: Buxoro eFootball Market"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Client Admin login</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Client Admin login" fieldKey="sa_create_login" description="Mijoz umumiy Login sahifasiga kirishda ishlatadigan noyob username." validation="Bo‘sh joylarsiz, lotin harflari va raqamlar." example="buxoro_admin" />
              </label>
              <input
                required
                value={form.login}
                onChange={(e) => setForm({ ...form, login: e.target.value })}
                placeholder="buxoro_admin"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Boshlang‘ich parol</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Boshlang‘ich parol" fieldKey="sa_create_password" description="Client Admin uchun vaqtinchalik parol. Bazada scrypt hash ko‘rinishida saqlanadi." validation="Kamida 8 ta belgi." />
              </label>
              <input
                required
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="Kamida 8 ta belgi"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Client Telegram Admin ID</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Client Telegram Admin ID" fieldKey="sa_create_tg_admin_id" description="Mijozning shaxsiy Telegram raqamli ID si. Bot ichidagi admin buyruqlari va bildirishnomalar uchun ishlatiladi." example="123456789" />
              </label>
              <input
                required
                value={form.telegramAdminId}
                onChange={(e) => setForm({ ...form, telegramAdminId: e.target.value })}
                placeholder="123456789"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Tarif rejasi</span>
                <HelpButton contextKey="sa.bots.plan" currentValue={form.plan} />
              </label>
              <select
                value={form.plan}
                onChange={(e) => setForm({ ...form, plan: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="STARTER">Starter</option>
                <option value="PRO">Pro</option>
                <option value="ENTERPRISE">Enterprise</option>
              </select>
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Obuna boshlanishi</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Obuna boshlanishi" fieldKey="sa_create_sub_start" description="Mijoz botining obuna muddati boshlanadigan sana." />
              </label>
              <input
                type="date"
                required
                value={form.subscriptionStart}
                onChange={(e) => setForm({ ...form, subscriptionStart: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Obuna tugashi</span>
                <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Obuna tugashi" fieldKey="sa_create_sub_end" description="Obuna yakunlanadigan sana. Bu sanadan keyin bot avtomatik to‘xtatilishi mumkin." />
              </label>
              <input
                type="date"
                required
                value={form.subscriptionEnd}
                onChange={(e) => setForm({ ...form, subscriptionEnd: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Telegram BOT_TOKEN</span>
              <HelpButton contextKey="sa.bots.bot_token" />
            </label>
            <input
              required
              value={form.botToken}
              onChange={(e) => setForm({ ...form, botToken: e.target.value })}
              placeholder="123456789:AAH... (AES-256 bilan shifrlab saqlanadi)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-4 text-xs text-slate-600 dark:text-slate-300">
            <div className="inline-flex items-center gap-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.mustChangePassword}
                  onChange={(e) => setForm({ ...form, mustChangePassword: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Birinchi kirishda parolni almashtirish majburiy
              </label>
              <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="CHECKBOX" field="Birinchi kirishda parolni almashtirish" fieldKey="sa_create_must_change" description="Yoqilsa, Client Admin dastlabki parol bilan kirganida darhol o‘zining yangi parolini kiritishga majbur bo‘ladi." />
            </div>
            <div className="inline-flex items-center gap-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.skipLiveTelegramCheck}
                  onChange={(e) => setForm({ ...form, skipLiveTelegramCheck: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Sinov token (jonli getMe tekshiruvini o‘tkazib yuborish)
              </label>
              <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="CHECKBOX" field="Sinov token rejimi" fieldKey="sa_create_skip_tg" description="Faqat test uchun: yoqilsa, Telegram API getMe tekshiruvisiz tenant yaratiladi. Real bot uchun o‘chiring." />
            </div>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Izoh (ixtiyoriy)</span>
              <HelpButton page="Bot Constructor" section="Yangi tenant yaratish" elementType="INPUT" field="Izoh" fieldKey="sa_create_notes" description="Mijoz yoki kelishuv haqida faqat Super Admin ko‘radigan ichki eslatma." />
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              {creating && <Loader2 className="h-4 w-4 animate-spin" />}
              Yaratish va ulash
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(hamyonTarget)}
        onClose={() => setHamyonTarget(null)}
        title={hamyonTarget ? `Hamyon API — ${hamyonTarget.name}` : 'Hamyon API'}
      >
        {hamyonTarget && (
          <HamyonSettingsTab
            authFetch={authFetch}
            toast={toast}
            initialTenantId={hamyonTarget.tenantId}
            embedded
          />
        )}
      </Modal>
    </div>
  );
}

// ==================== 3. CLIENT ADMINS ====================
function ClientAdminsView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [rows, setRows] = useState<SuperClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [resetTarget, setResetTarget] = useState<SuperClientRow | null>(null);
  const [hamyonTarget, setHamyonTarget] = useState<{ tenantId: number; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [mustChange, setMustChange] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/super-admin/clients');
      if (res.ok) {
        const d = (await res.json()) as { clients: SuperClientRow[] };
        setRows(d.clients);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReset = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const res = await authFetch(`/api/v1/super-admin/clients/${resetTarget.tenant.id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword, mustChangePassword: mustChange }),
    });
    const d = (await res.json()) as { error?: string; message?: string };
    if (res.ok) {
      toast(d.message || 'Parol yangilandi', 'success');
      setResetTarget(null);
      setNewPassword('');
      void load();
    } else {
      toast(d.error || 'Xatolik yuz berdi', 'error');
    }
  };

  const toggleBlock = async (row: SuperClientRow) => {
    const action = row.admin?.status === 'ACTIVE' ? 'block' : 'unblock';
    const res = await authFetch(`/api/v1/super-admin/clients/${row.tenant.id}/${action}`, {
      method: 'POST',
    });
    if (res.ok) {
      toast(
        action === 'block'
          ? 'Client Admin bloklandi (bot tokeni saqlanib qoldi)'
          : 'Client Admin qayta faollashtirildi',
        'success',
      );
      void load();
    } else {
      toast('Amal bajarilmadi', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-lg font-bold">Client Admin akkauntlari</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Akkaunt holati va tenant bot holati bir-biridan mustaqil boshqariladi. Eski parollar hech qachon ko‘rsatilmaydi.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-6"><TableSkeleton rows={4} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3.5"><ColLabel label="Client Admin" page="Client Adminlar" section="Akkauntlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_ca_col_admin" description="Mijoz administratorining ismi va umumiy Login sahifasida ishlatiladigan noyob login nomi." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Biriktirilgan Tenant" page="Client Adminlar" section="Akkauntlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_ca_col_tenant" description="Ushbu admin boshqaradigan marketplace nomi va Telegram bot username." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Oxirgi kirish" page="Client Adminlar" section="Akkauntlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_ca_col_lastlogin" description="Administrator panelga oxirgi muvaffaqiyatli kirgan sana va vaqt." /></th>
                  <th className="px-4 py-3.5"><ColLabel label="Akkaunt holati" page="Client Adminlar" section="Akkauntlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_ca_col_status" description="Admin akkaunti faol yoki bloklangani hamda parol almashtirish kutilayotganini ko‘rsatadi." /></th>
                  <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Amallar" page="Client Adminlar" section="Akkauntlar jadvali" elementType="TABLE_COLUMN" fieldKey="sa_ca_col_actions" description="Parolni reset qilish, akkauntni bloklash yoki qayta faollashtirish tugmalari." /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.tenant.id}>
                    <td className="px-5 py-3.5">
                      <p className="font-medium">{r.admin?.fullName || r.tenant.clientName}</p>
                      <p className="font-mono text-xs text-slate-500">{r.admin?.login || 'Yaratilmagan'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p>{r.tenant.name}</p>
                      <p className="font-mono text-xs text-slate-500">@{r.bot?.botUsername || '—'}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-slate-500 tabular-nums">
                      {formatDateTime(r.admin?.lastLoginAt)}
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      {r.admin ? (
                        <span className={`font-medium ${statusTextColor(r.admin.status)}`}>
                          {r.admin.status === 'ACTIVE' ? 'Faol' : 'Bloklangan'}
                          {r.admin.mustChangePassword ? ' · Parol almashtirish kutilmoqda' : ''}
                        </span>
                      ) : (
                        <span className="text-slate-400">Biriktirilmagan</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setHamyonTarget({ tenantId: r.tenant.id, name: r.tenant.name })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap"
                        >
                          <CreditCard className="h-3.5 w-3.5" /> Hamyon API
                        </button>
                        {r.admin && (
                          <>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setResetTarget(r)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <KeyRound className="h-3.5 w-3.5" /> Parolni reset
                              </button>
                              <HelpButton contextKey="sa.clients.reset_password" />
                            </div>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleBlock(r)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                {r.admin.status === 'ACTIVE' ? (
                                  <><ShieldBan className="h-3.5 w-3.5 text-rose-600" /> Bloklash</>
                                ) : (
                                  <><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Faollashtirish</>
                                )}
                              </button>
                              <HelpButton page="Client Adminlar" section="Amallar" elementType="BUTTON" field="Bloklash / Faollashtirish" fieldKey="sa_ca_toggle_block" description="Faqat Client Adminning panelga kirishini bloklaydi yoki ochadi. Telegram bot tokeni va sozlamalari saqlanib qoladi." />
                            </div>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={Boolean(resetTarget)}
        title={`Parolni reset qilish: ${resetTarget?.admin?.login || ''}`}
        onClose={() => setResetTarget(null)}
      >
        <form onSubmit={handleReset} className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Yangi parol o‘rnatilishi bilan ushbu Client Adminning barcha aktiv sessiyalari darhol bekor qilinadi.
          </p>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Yangi vaqtinchalik parol</span>
              <HelpButton page="Client Adminlar" section="Parolni reset qilish" elementType="INPUT" field="Yangi vaqtinchalik parol" fieldKey="sa_ca_reset_input" description="Mijozga yuboriladigan yangi parol. Saqlanganda barcha eski sessiyalar bekor qilinadi." validation="Kamida 8 ta belgi." />
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Kamida 8 ta belgi"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={mustChange}
                onChange={(e) => setMustChange(e.target.checked)}
              />
              Keyingi kirishda parolni o‘zgartirishni talab qilish
            </label>
            <HelpButton page="Client Adminlar" section="Parolni reset qilish" elementType="CHECKBOX" field="Parolni o‘zgartirishni talab qilish" fieldKey="sa_ca_reset_must" description="Belgilansa, admin vaqtinchalik parol bilan kirganida darhol shaxsiy parol o‘rnatishi shart bo‘ladi." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setResetTarget(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm">
              Bekor qilish
            </button>
            <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500">
              Parolni yangilash
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(hamyonTarget)}
        onClose={() => setHamyonTarget(null)}
        title={hamyonTarget ? `Hamyon API — ${hamyonTarget.name}` : 'Hamyon API'}
      >
        {hamyonTarget && (
          <HamyonSettingsTab
            authFetch={authFetch}
            toast={toast}
            initialTenantId={hamyonTarget.tenantId}
            embedded
          />
        )}
      </Modal>
    </div>
  );
}

// ==================== 4. SYSTEM SETTINGS (DB-DRIVEN) ====================
function GlobalSettingsView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  return <SystemSettingsPanel authFetch={authFetch} toast={toast} />;
}

// ==================== 5. GLOBAL TEMPLATES ====================
function GlobalTemplatesView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [templates, setTemplates] = useState<Array<{ key: string; title: string; content: string }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    authFetch('/api/v1/super-admin/templates')
      .then((r) => r.json())
      .then((d: { templates?: Array<{ key: string; title: string; content: string }> }) => {
        setTemplates(d.templates || []);
      })
      .finally(() => setLoading(false));
  }, [authFetch]);

  const save = async (tpl: { key: string; title: string; content: string }) => {
    const res = await authFetch(`/api/v1/super-admin/templates/${tpl.key}`, {
      method: 'PUT',
      body: JSON.stringify({ title: tpl.title, content: tpl.content }),
    });
    if (res.ok) toast('Shablon saqlandi', 'success');
    else toast('Saqlab bo‘lmadi', 'error');
  };

  if (loading) return <TableSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      {templates.map((tpl, idx) => (
        <div key={tpl.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold">{tpl.title}</h3>
                <p className="font-mono text-xs text-slate-500">{tpl.key}</p>
              </div>
              <HelpButton page="Global shablonlar" section="Shablon kartasi" elementType="SECTION" field={tpl.title} fieldKey={`sa_tpl_${tpl.key}`} description={`"${tpl.title}" (${tpl.key}) — barcha tenant botlari uchun ishlatiladigan standart xabar yoki qoida matni. O‘zgartirib Saqlash tugmasini bosing.`} />
            </div>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => save(tpl)}
                className="rounded-lg bg-slate-900 dark:bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-indigo-500"
              >
                Saqlash
              </button>
              <HelpButton page="Global shablonlar" section="Amallar" elementType="BUTTON" field="Shablonni saqlash" fieldKey={`sa_tpl_save_${tpl.key}`} description="Tahrirlangan matnni ma’lumotlar bazasiga saqlaydi va yangi xabarlarda qo‘llaydi." />
            </div>
          </div>
          <textarea
            rows={4}
            value={tpl.content}
            onChange={(e) => {
              const next = [...templates];
              next[idx] = { ...tpl, content: e.target.value };
              setTemplates(next);
            }}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
          />
        </div>
      ))}
    </div>
  );
}

// ==================== 6. MONITORING ====================
function MonitoringView({ authFetch }: { authFetch: (u: string, i?: RequestInit) => Promise<Response> }) {
  const [tab, setTab] = useState<'webhooks' | 'audits' | 'system'>('audits');
  const [data, setData] = useState<{
    webhookLogs: Array<{ id: number; eventType: string; statusCode: number; payloadSummary: string; createdAt: string }>;
    authAuditLogs: Array<{ id: number; action: string; loginAttempted: string | null; ipAddress: string | null; details: string | null; createdAt: string }>;
    systemLogs: Array<{ id: number; level: string; category: string; message: string; createdAt: string }>;
  } | null>(null);

  useEffect(() => {
    authFetch('/api/v1/super-admin/monitoring')
      .then((r) => r.json())
      .then(setData);
  }, [authFetch]);

  return (
    <div className="space-y-5">
      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
        {(
          [
            ['audits', 'Auth audit loglari', 'Login urinishlari, parol o‘zgartirish va sessiya hodisalari jurnali.'],
            ['webhooks', 'Telegram webhooklar', 'Telegram serveridan kelgan yangilanishlar va HTTP javob kodlari jurnali.'],
            ['system', 'Tizim loglari', 'Backend, to‘lov engine va AI Assistant hodisalari hamda xatoliklari.'],
          ] as const
        ).map(([id, label, desc]) => (
          <div
            key={id}
            className={`inline-flex items-center gap-1 rounded-md pr-1 transition-colors ${
              tab === id ? 'bg-white dark:bg-slate-950 shadow-sm' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => setTab(id)}
              className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
            <HelpButton page="Monitoring va loglar" section="Ichki bo‘limlar" elementType="MENU" field={label} fieldKey={`sa_mon_tab_${id}`} description={desc} />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        {!data ? (
          <div className="p-6"><TableSkeleton rows={5} /></div>
        ) : tab === 'audits' ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-4 py-3"><ColLabel label="Hodisa" page="Monitoring va loglar" section="Auth audit loglari" elementType="TABLE_COLUMN" fieldKey="sa_audit_action" description="Bajarilgan xavfsizlik hodisasi turi (masalan: LOGIN_SUCCESS, LOGIN_FAILED, PASSWORD_RESET)." /></th>
                <th className="px-4 py-3"><ColLabel label="Login" page="Monitoring va loglar" section="Auth audit loglari" elementType="TABLE_COLUMN" fieldKey="sa_audit_login" description="Urinish amalga oshirilgan foydalanuvchi login nomi." /></th>
                <th className="px-4 py-3"><ColLabel label="IP" page="Monitoring va loglar" section="Auth audit loglari" elementType="TABLE_COLUMN" fieldKey="sa_audit_ip" description="So‘rov yuborilgan qurilmaning IP manzili." /></th>
                <th className="px-4 py-3"><ColLabel label="Tafsilot" page="Monitoring va loglar" section="Auth audit loglari" elementType="TABLE_COLUMN" fieldKey="sa_audit_details" description="Hodisa bo‘yicha qo‘shimcha qisqa izoh." /></th>
                <th className="px-4 py-3 text-right"><ColLabel align="right" label="Vaqt" page="Monitoring va loglar" section="Auth audit loglari" elementType="TABLE_COLUMN" fieldKey="sa_audit_time" description="Hodisa qayd etilgan aniq sana va vaqt." /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.authAuditLogs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-mono font-medium">{l.action}</td>
                  <td className="px-4 py-3 font-mono">{l.loginAttempted || '—'}</td>
                  <td className="px-4 py-3 font-mono text-slate-500">{l.ipAddress || '—'}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{l.details || '—'}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{formatDateTime(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === 'webhooks' ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-4 py-3"><ColLabel label="Tur" page="Monitoring va loglar" section="Webhook loglari" elementType="TABLE_COLUMN" fieldKey="sa_wh_type" description="Telegram yoki to‘lov provideridan kelgan webhook hodisasi turi." /></th>
                <th className="px-4 py-3"><ColLabel label="Kod" page="Monitoring va loglar" section="Webhook loglari" elementType="TABLE_COLUMN" fieldKey="sa_wh_code" description="Server qaytargan HTTP holat kodi (200 — muvaffaqiyatli)." /></th>
                <th className="px-4 py-3"><ColLabel label="Xulosa" page="Monitoring va loglar" section="Webhook loglari" elementType="TABLE_COLUMN" fieldKey="sa_wh_summary" description="Kelgan so‘rovning maxfiy ma’lumotlardan tozalangan qisqa mazmuni." /></th>
                <th className="px-4 py-3 text-right"><ColLabel align="right" label="Vaqt" page="Monitoring va loglar" section="Webhook loglari" elementType="TABLE_COLUMN" fieldKey="sa_wh_time" description="Webhook qabul qilingan vaqt." /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.webhookLogs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-mono">{l.eventType}</td>
                  <td className="px-4 py-3 font-mono">{l.statusCode}</td>
                  <td className="px-4 py-3">{l.payloadSummary}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{formatDateTime(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-4 py-3"><ColLabel label="Kategoriya" page="Monitoring va loglar" section="Tizim loglari" elementType="TABLE_COLUMN" fieldKey="sa_sys_cat" description="Log tegishli bo‘lgan modul (masalan: AI_ASSISTANT, CONFIG, TELEGRAM, PAYMENT)." /></th>
                <th className="px-4 py-3"><ColLabel label="Daraja" page="Monitoring va loglar" section="Tizim loglari" elementType="TABLE_COLUMN" fieldKey="sa_sys_level" description="Hodisa muhimligi: INFO, WARN yoki ERROR." /></th>
                <th className="px-4 py-3"><ColLabel label="Xabar" page="Monitoring va loglar" section="Tizim loglari" elementType="TABLE_COLUMN" fieldKey="sa_sys_msg" description="Qayd etilgan xato yoki texnik hodisa tafsiloti." /></th>
                <th className="px-4 py-3 text-right"><ColLabel align="right" label="Vaqt" page="Monitoring va loglar" section="Tizim loglari" elementType="TABLE_COLUMN" fieldKey="sa_sys_time" description="Hodisa yozilgan aniq vaqt." /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.systemLogs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-mono">{l.category}</td>
                  <td className="px-4 py-3 font-mono">{l.level}</td>
                  <td className="px-4 py-3">{l.message}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{formatDateTime(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ==================== 8. ALL TENANTS LISTINGS (SELL & BUY) ====================
interface SuperListingRow {
  id: number;
  tenantId: number;
  tenantName: string;
  tenantSlug: string;
  listingCode: string;
  type: 'SELL' | 'BUY';
  title: string;
  priceUzs: number;
  feeUzs: number;
  teamStrength: number | null;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  description: string;
  status: string;
  rejectReason: string | null;
  lastPublishError: string | null;
  telegramMessageId: string | null;
  ownerName: string;
  ownerUsername: string | null;
  images: string[];
  createdAt: string;
}

function SuperListingsView({
  authFetch,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  wsSeq: number;
}) {
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SELL' | 'BUY'>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [tenantId, setTenantId] = useState('ALL');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<SuperListingRow[]>([]);
  const [tenantOptions, setTenantOptions] = useState<Array<{ id: number; name: string; slug: string }>>([]);
  const [counts, setCounts] = useState({ total: 0, sell: 0, buy: 0 });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SuperListingRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (typeFilter !== 'ALL') qs.set('type', typeFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (tenantId !== 'ALL') qs.set('tenantId', tenantId);
      if (search.trim()) qs.set('search', search.trim());
      const res = await authFetch(`/api/v1/super-admin/listings?${qs.toString()}`);
      if (res.ok) {
        const d = (await res.json()) as {
          listings: SuperListingRow[];
          tenants: Array<{ id: number; name: string; slug: string }>;
          counts: { total: number; sell: number; buy: number };
        };
        setRows(d.listings);
        setTenantOptions(d.tenants);
        setCounts(d.counts);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, typeFilter, statusFilter, tenantId, search]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Jami ko‘rsatilgan" value={counts.total} />
        <StatCard label="Akkaunt sotish (SELL)" value={counts.sell} />
        <StatCard label="Akkaunt sotib olish (BUY)" value={counts.buy} />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
            {(
              [
                ['ALL', 'Barchasi', 'Barcha tenantlardagi SELL va BUY e’lonlarini birgalikda ko‘rsatadi.'],
                ['SELL', 'Akkaunt sotish', 'Faqat sotuvchi (SELL, rasmli va sotuv narxli) e’lonlarni filtrlaydi.'],
                ['BUY', 'Akkaunt sotib olish', 'Faqat xaridor (BUY, rasmsiz, budjet va talabli) e’lonlarni filtrlaydi.'],
              ] as const
            ).map(([k, label, desc]) => (
              <div
                key={k}
                className={`inline-flex items-center gap-0.5 rounded-md pr-1 ${
                  typeFilter === k ? 'bg-white dark:bg-slate-950 shadow-sm' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => setTypeFilter(k)}
                  className={`px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    typeFilter === k
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
                <HelpButton page="E’lonlar" section="Tur filtri" elementType="MENU" field={label} fieldKey={`sa_list_type_${k}`} description={desc} />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1">
              <select
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                <option value="ALL">Barcha tenantlar</option>
                {tenantOptions.map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.name}
                  </option>
                ))}
              </select>
              <HelpButton page="E’lonlar" section="Filtrlar" elementType="SELECT" field="Tenant filtri" fieldKey="sa_list_tenant" description="Tanlangan client bot (tenant) bo‘yicha e’lonlarni ajratib ko‘rsatadi." />
            </div>

            <div className="inline-flex items-center gap-1">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                <option value="ALL">Barcha holatlar</option>
                <option value="PENDING_MODERATION">Moderatsiyada</option>
                <option value="ACTIVE">Faol</option>
                <option value="PENDING_PAYMENT">To‘lov kutilmoqda</option>
                <option value="READY_TO_SUBMIT">Tasdiqlash kutilmoqda</option>
                <option value="SOLD">Sotilgan / Yakunlangan</option>
                <option value="REJECTED">Rad etilgan</option>
              </select>
              <HelpButton page="E’lonlar" section="Filtrlar" elementType="SELECT" field="Holat filtri" fieldKey="sa_list_status" description="E’lon holati bo‘yicha saralash." />
            </div>

            <div className="flex items-center gap-1">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Kod, nom, talab..."
                  className="w-48 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-2 text-xs"
                />
              </div>
              <HelpButton page="E’lonlar" section="Qidiruv" elementType="INPUT" field="E’lon qidirish" fieldKey="sa_list_search" description="Kod, sarlavha, talab, tenant yoki username bo‘yicha qidirish." />
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        {loading ? (
          <div className="p-6"><TableSkeleton rows={6} /></div>
        ) : rows.length === 0 ? (
          <div className="p-6"><EmptyState title="E’lonlar topilmadi" description="Tanlangan filtr bo‘yicha e’lon mavjud emas." /></div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3.5"><ColLabel label="E’lon" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_item" description="E’lon kodi, turi (Sotish / Sotib olish) va nomi yoki xaridor talabi." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Tenant" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_tenant" description="E’lon tegishli bo‘lgan client marketplace." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Egasi" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_owner" description="E’lon bergan Telegram foydalanuvchi." /></th>
                <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Narx / Budjet" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_price" description="SELL uchun sotuv narxi, BUY uchun xaridor budjeti." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Holat" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_status" description="E’lonning joriy holati." /></th>
                <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Amal" page="E’lonlar" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_list_col_action" description="To‘liq tafsilotlarni ochish." /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((l) => {
                const isBuy = l.type === 'BUY';
                return (
                  <tr key={l.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        {isBuy ? (
                          <div className="flex h-10 w-12 rounded-md shrink-0 items-center justify-center bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-300 border border-sky-200/70 dark:border-sky-900/60">
                            <ShoppingCart className="h-4 w-4" />
                          </div>
                        ) : (
                          <div className="relative h-10 w-12 rounded-md overflow-hidden shrink-0 bg-slate-100 dark:bg-slate-800">
                            <ImageWithFallback src={l.images[0] || ''} alt={l.title} className="h-full w-full object-cover" />
                            {l.images.length > 1 && (
                              <span className="absolute bottom-0.5 right-0.5 inline-flex items-center gap-0.5 rounded bg-slate-950/80 px-1 text-[9px] font-mono text-white">
                                <Images className="h-2.5 w-2.5" /> {l.images.length}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-medium truncate max-w-[230px]">
                            {isBuy ? l.description || l.title : l.title}
                          </p>
                          <p className="font-mono text-xs text-slate-500">
                            {l.listingCode} ·{' '}
                            <span className={isBuy ? 'text-sky-600 dark:text-sky-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>
                              {isBuy ? 'Sotib olish' : 'Sotish'}
                            </span>
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      <p className="font-medium">{l.tenantName}</p>
                      <p className="font-mono text-slate-500">/{l.tenantSlug}</p>
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      <p>{l.ownerName}</p>
                      <p className="font-mono text-slate-500">{l.ownerUsername ? `@${l.ownerUsername}` : '—'}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap text-xs">
                      {isBuy ? (
                        <span className="text-sky-700 dark:text-sky-300 font-semibold">Budjet: {formatUzs(l.priceUzs)}</span>
                      ) : l.exchangeOnly ? (
                        'Faqat obmen'
                      ) : (
                        formatUzs(l.priceUzs)
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs font-medium whitespace-nowrap">
                      <span className={statusTextColor(l.status)}>
                        {isBuy && l.status === 'SOLD'
                          ? 'Yakunlangan'
                          : LISTING_STATUS_LABEL[l.status] || l.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(l)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Ko‘rish
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={Boolean(selected)}
        title={
          selected
            ? `${selected.listingCode} · ${selected.type === 'BUY' ? 'Akkaunt sotib olish' : selected.title}`
            : ''
        }
        onClose={() => setSelected(null)}
        maxWidth="max-w-lg"
      >
        {selected && (
          <div className="space-y-4">
            {selected.type === 'BUY' ? (
              <div className="flex items-center gap-2 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/30 px-3.5 py-2.5 text-xs font-medium text-sky-800 dark:text-sky-200">
                <ShoppingCart className="h-4 w-4 shrink-0" />
                <span>Akkaunt sotib olish (BUY) — rasm talab qilinmaydi.</span>
              </div>
            ) : (
              <ListingImageGallery images={selected.images} alt={selected.title} className="h-56" />
            )}
            <div className="grid grid-cols-2 gap-3 text-xs border-y border-slate-100 dark:border-slate-800 py-3">
              <div><span className="text-slate-500">Tenant:</span> <span className="font-medium">{selected.tenantName}</span></div>
              <div><span className="text-slate-500">Murojaat:</span> <span className="font-mono">{selected.ownerUsername ? `@${selected.ownerUsername}` : selected.ownerName}</span></div>
              <div>
                <span className="text-slate-500">{selected.type === 'BUY' ? 'Budjet:' : 'Narx:'}</span>{' '}
                <span className="font-mono font-semibold">
                  {selected.type === 'BUY'
                    ? formatUzs(selected.priceUzs)
                    : selected.exchangeOnly
                      ? 'Faqat obmen'
                      : formatUzs(selected.priceUzs)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Komissiya:</span>{' '}
                {selected.feeUzs <= 0 ? (
                  <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    Bepul
                  </span>
                ) : (
                  <span className="font-mono">{formatUzs(selected.feeUzs)}</span>
                )}
              </div>
              <div><span className="text-slate-500">{selected.type === 'BUY' ? 'Min OVR:' : 'Jamoa kuchi:'}</span> <span className="font-mono">{selected.teamStrength || '—'}</span></div>
              <div><span className="text-slate-500">Sana:</span> <span className="font-mono">{formatShortDate(selected.createdAt)}</span></div>
              <div>
                <span className="text-slate-500">Google:</span>{' '}
                {selected.type === 'BUY' ? (selected.googleLinked ? 'Kerak' : 'Farqi yo‘q') : selected.googleLinked ? 'Ulangan' : 'Yo‘q'}
              </div>
              <div>
                <span className="text-slate-500">Game Center:</span>{' '}
                {selected.type === 'BUY' ? (selected.gameCenterLinked ? 'Kerak' : 'Farqi yo‘q') : selected.gameCenterLinked ? 'Ulangan' : 'Yo‘q'}
              </div>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                {selected.type === 'BUY' ? 'Xaridor talabi' : 'Tavsif'}
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {selected.description}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
