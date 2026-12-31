import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  CreditCard,
  Edit3,
  ExternalLink,
  Images,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShoppingCart,
  Sun,
  Tag,
  Trash2,
  Users,
  X,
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
import {
  formatDateTime,
  formatShortDate,
  formatUzs,
  LISTING_STATUS_LABEL,
  PAYMENT_STATUS_LABEL,
  statusTextColor,
} from '../lib/format.ts';
import { HelpProvider } from '../contexts/HelpContext.tsx';
import HelpButton, { ColLabel } from '../components/HelpButton.tsx';
import AiChatDrawer from '../components/AiChatDrawer.tsx';
import {
  ListingImageGallery,
  ServerImageUploader,
  type ListingImageItem,
} from '../components/ImageUploader.tsx';

const NAV_ITEMS = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard, helpKey: 'ca.nav.dashboard' },
  { to: '/admin/listings', label: 'E’lonlar', icon: Layers, helpKey: 'ca.nav.listings' },
  { to: '/admin/pricing', label: 'Narx tariflari', icon: Tag, helpKey: 'ca.nav.pricing' },
  { to: '/admin/users', label: 'Foydalanuvchilar', icon: Users, helpKey: 'ca.nav.users' },
  { to: '/admin/payments', label: 'To‘lovlar', icon: CreditCard, helpKey: 'ca.nav.payments' },
  { to: '/admin/channel', label: 'Telegram sozlamalari', icon: Shield, helpKey: 'ca.nav.telegram' },
  { to: '/admin/broadcast', label: 'Broadcast', icon: Megaphone, helpKey: 'ca.nav.broadcast' },
  { to: '/admin/settings', label: 'Sozlamalar va profil', icon: Settings, helpKey: 'ca.nav.settings' },
];

export default function ClientAdminLayout() {
  const { user, tenant, logout, theme, toggleTheme, authFetch, wsEvent } = useAuth();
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
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Clean Emerald Client Admin Sidebar (distinct from Super Admin) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5">
          <div className="min-w-0">
            <p className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
              {tenant?.name || 'Marketplace Panel'}
            </p>
            <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 truncate">
              @{tenant?.botUsername || 'client_bot'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-slate-400 hover:text-slate-700 dark:hover:text-white"
            aria-label="Yopish"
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
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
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
                  className={active ? 'border-emerald-400/60 bg-emerald-500/40 text-white hover:bg-emerald-500 hover:text-white' : ''}
                />
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900 dark:text-white truncate">{user?.fullName}</p>
            <p className="text-slate-500 font-mono truncate">Obuna: {formatShortDate(tenant?.subscriptionEndsAt)}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to={tenant?.slug ? `/webapp/${tenant.slug}` : '/webapp'}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" /> WebApp
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Mavzuni almashtirish"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
              aria-label="Chiqish"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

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
              <h1 className="font-display text-base font-semibold truncate">
                {NAV_ITEMS.find((i) => location.pathname.startsWith(i.to))?.label || 'Dashboard'}
              </h1>
              <HelpButton
                contextKey={NAV_ITEMS.find((i) => location.pathname.startsWith(i.to))?.helpKey || 'ca.nav.dashboard'}
              />
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <Link
              to="/admin/listings"
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
            >
              Moderatsiya navbati
            </Link>
            <HelpButton page="Dashboard" section="Yuqori panel" elementType="BUTTON" field="Moderatsiya navbati" fieldKey="ca_header_moderation" description="Tekshiruv kutayotgan yangi e’lonlar ro‘yxatiga tez o‘tish tugmasi." />
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Routes>
            <Route path="dashboard" element={<ClientDashboard authFetch={authFetch} wsSeq={wsEvent?.seq || 0} />} />
            <Route path="listings" element={<ListingsView authFetch={authFetch} toast={push} wsSeq={wsEvent?.seq || 0} />} />
            <Route path="pricing" element={<PricingTiersView authFetch={authFetch} toast={push} />} />
            <Route path="users" element={<UsersView authFetch={authFetch} toast={push} />} />
            <Route path="payments" element={<PaymentsView authFetch={authFetch} toast={push} wsSeq={wsEvent?.seq || 0} />} />
            <Route path="channel" element={<TelegramSettingsView authFetch={authFetch} toast={push} />} />
            <Route path="telegram" element={<TelegramSettingsView authFetch={authFetch} toast={push} />} />
            <Route path="broadcast" element={<BroadcastView authFetch={authFetch} toast={push} wsEvent={wsEvent} />} />
            <Route path="settings" element={<ClientSettingsView authFetch={authFetch} toast={push} />} />
            <Route path="*" element={<ClientDashboard authFetch={authFetch} wsSeq={wsEvent?.seq || 0} />} />
          </Routes>
        </main>
      </div>

      <ToastHost toasts={toasts} onDismiss={dismiss} />
      <AiChatDrawer />
    </div>
    </HelpProvider>
  );
}

// ==================== 1. CLIENT DASHBOARD ====================
function ClientDashboard({
  authFetch,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  wsSeq: number;
}) {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<{
    stats: Record<string, number>;
    ratio: Array<{ name: string; value: number }>;
    chart: Array<{ date: string; revenue: number; listings: number; users: number }>;
    topUsers: Array<{ id: number; firstName: string; username: string | null; listingsCount: number }>;
    recentOrders: Array<{ id: number; orderCode: string; userLabel: string; uniqueAmountUzs: number; status: string; createdAt: string }>;
  } | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch(`/api/v1/admin/dashboard?days=${days}`);
    if (res.ok) setData(await res.json());
  }, [authFetch, days]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  if (!data) return <TableSkeleton rows={6} />;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Faqat sizning tenantingizga tegishli real savdo va foydalanuvchi ko‘rsatkichlari.
        </p>
        <div className="inline-flex items-center gap-1.5">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                  days === d
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d} kun
              </button>
            ))}
          </div>
          <HelpButton page="Dashboard" section="Davr filtri" elementType="BUTTON" field="Statistika davri (7/14/30 kun)" fieldKey="ca_dash_days" description="Barcha grafik va ko‘rsatkichlar qaysi kunlar oralig‘i bo‘yicha hisoblanishini tanlaydi." />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Jami foydalanuvchilar" value={data.stats['totalUsers'] ?? 0} hint={`Bugun yangi: +${data.stats['todayNewUsers'] ?? 0}`} helpKey="common.stat.overview" />
        <StatCard label="Faol e’lonlar" value={data.stats['activeListings'] ?? 0} hint={`Moderatsiyada: ${data.stats['pendingModeration'] ?? 0}`} helpKey="common.stat.overview" />
        <StatCard label="Oylik tushum" value={formatUzs(data.stats['monthlyRevenueUzs'])} hint={`Bugungi tushum: ${formatUzs(data.stats['todayRevenueUzs'])}`} helpKey="common.stat.overview" />
        <StatCard label="Balans to‘ldirishlar" value={formatUzs(data.stats['totalTopupsUzs'])} hint={`E’lon to‘lovlari: ${formatUzs(data.stats['listingPaymentsUzs'])}`} helpKey="common.stat.overview" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-4">
            <h2 className="font-display text-base font-semibold">Tushum dinamikasi</h2>
            <HelpButton page="Dashboard" section="Tushum dinamikasi" elementType="SECTION" field="Tushum dinamikasi" fieldKey="ca_dash_rev_chart" description="Tanlangan davr bo‘yicha tasdiqlangan e’lon va balans to‘lovlarining kunlik tushum grafigi." />
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.chart}>
                <defs>
                  <linearGradient id="caRev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <Tooltip formatter={(val) => formatUzs(Number(val))} />
                <Area type="monotone" dataKey="revenue" stroke="#059669" strokeWidth={2} fill="url(#caRev)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-4">
            <h2 className="font-display text-base font-semibold">Sotish va olish nisbati</h2>
            <HelpButton page="Dashboard" section="Sotish va olish nisbati" elementType="SECTION" field="Sotish va olish nisbati" fieldKey="ca_dash_ratio" description="Marketplace’dagi sotish (SELL) va sotib olish (BUY) e’lonlarining ulush taqsimoti." />
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.ratio} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={3}>
                  <Cell fill="#059669" />
                  <Cell fill="#0284c7" />
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center justify-center gap-6 text-xs text-slate-600 dark:text-slate-300 mt-2">
            {data.ratio.map((item, idx) => (
              <span key={item.name} className="font-mono tabular-nums">
                {item.name}: {item.value} {idx === 0 ? '(sotish)' : '(olish)'}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-4">
            <h2 className="font-display text-base font-semibold">E’lonlar va yangi foydalanuvchilar</h2>
            <HelpButton page="Dashboard" section="Faollik grafigi" elementType="SECTION" field="E’lonlar va yangi foydalanuvchilar" fieldKey="ca_dash_bar" description="Kunlik qo‘shilgan yangi e’lonlar va botga qo‘shilgan foydalanuvchilar soni taqqoslanadi." />
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip />
                <Bar dataKey="listings" name="E’lonlar" fill="#059669" radius={[4, 4, 0, 0]} />
                <Bar dataKey="users" name="Foydalanuvchilar" fill="#64748b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-4">
            <h2 className="font-display text-base font-semibold">So‘nggi to‘lovlar</h2>
            <HelpButton page="Dashboard" section="So‘nggi to‘lovlar" elementType="SECTION" field="So‘nggi to‘lovlar" fieldKey="ca_dash_orders" description="Oxirgi yaratilgan yoki tasdiqlangan to‘lov buyurtmalari va ularning holati." />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {data.recentOrders.map((o) => (
              <div key={o.id} className="flex items-center justify-between py-3 gap-2">
                <div className="min-w-0">
                  <p className="font-mono font-medium text-slate-900 dark:text-slate-100">{o.orderCode}</p>
                  <p className="text-slate-500 truncate">{o.userLabel}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono tabular-nums font-medium">{formatUzs(o.uniqueAmountUzs)}</p>
                  <p className={statusTextColor(o.status)}>{PAYMENT_STATUS_LABEL[o.status] || o.status}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ==================== 2. LISTINGS MANAGEMENT ====================
interface ListingRow {
  id: number;
  listingCode: string;
  type: string;
  title: string;
  priceUzs: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  teamStrength: number | null;
  description: string;
  feeUzs: number;
  status: string;
  rejectReason: string | null;
  lastPublishError: string | null;
  telegramChannelId: string | null;
  telegramMessageId: string | null;
  ownerName: string;
  ownerUsername: string | null;
  images: string[];
  imageItems?: ListingImageItem[];
  createdAt: string;
}

function ListingsView({
  authFetch,
  toast,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
  wsSeq: number;
}) {
  const [status, setStatus] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SELL' | 'BUY'>('ALL');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<ListingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ListingRow | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    type: 'SELL' as 'SELL' | 'BUY',
    priceUzs: 0,
    teamStrength: '',
    exchangeAllowed: false,
    exchangeOnly: false,
    googleLinked: false,
    gameCenterLinked: false,
    description: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status !== 'ALL') qs.set('status', status);
      if (typeFilter !== 'ALL') qs.set('type', typeFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await authFetch(`/api/v1/admin/listings?${qs.toString()}`);
      if (res.ok) {
        const d = (await res.json()) as { listings: ListingRow[] };
        setRows(d.listings);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, status, typeFilter, search]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  const openListing = (l: ListingRow) => {
    setSelected(l);
    setPublishError(l.lastPublishError || null);
  };

  const openEditModal = (l: ListingRow) => {
    setEditForm({
      title: l.title,
      type: l.type === 'BUY' ? 'BUY' : 'SELL',
      priceUzs: l.priceUzs,
      teamStrength: l.teamStrength ? String(l.teamStrength) : '',
      exchangeAllowed: l.exchangeAllowed,
      exchangeOnly: l.exchangeOnly,
      googleLinked: l.googleLinked,
      gameCenterLinked: l.gameCenterLinked,
      description: l.description,
    });
    setEditModalOpen(true);
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setEditSaving(true);
    try {
      const isBuyEdit = editForm.type === 'BUY';
      const res = await authFetch(`/api/v1/admin/listings/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: isBuyEdit && editForm.title.trim().length < 4 ? 'Akkaunt sotib olish' : editForm.title,
          type: editForm.type,
          priceUzs: !isBuyEdit && editForm.exchangeOnly ? 0 : Number(editForm.priceUzs) || 0,
          teamStrength: editForm.teamStrength.trim() ? Number(editForm.teamStrength) : null,
          exchangeAllowed: editForm.exchangeAllowed,
          exchangeOnly: isBuyEdit ? false : editForm.exchangeOnly,
          googleLinked: editForm.googleLinked,
          gameCenterLinked: editForm.gameCenterLinked,
          description: editForm.description,
        }),
      });
      const d = (await res.json()) as { error?: string; listing?: Partial<ListingRow> };
      if (res.ok && d.listing) {
        toast('E’lon ma’lumotlari yangilandi', 'success');
        setSelected((prev) => (prev ? { ...prev, ...d.listing } : null));
        setEditModalOpen(false);
        void load();
      } else {
        toast(d.error || 'E’lonni saqlab bo‘lmadi', 'error');
      }
    } finally {
      setEditSaving(false);
    }
  };

  const approve = async (id: number) => {
    setPublishing(true);
    setPublishError(null);
    try {
      const res = await authFetch(`/api/v1/admin/listings/${id}/approve`, { method: 'POST' });
      const d = (await res.json()) as { error?: string; note?: string };
      if (res.ok) {
        toast(d.note || 'Post joylashtirildi.', 'success');
        setSelected(null);
        void load();
      } else {
        const msg = d.error || 'Post joylashtirish muvaffaqiyatsiz.';
        setPublishError(msg);
        toast(msg, 'error');
        void load();
      }
    } finally {
      setPublishing(false);
    }
  };

  const reject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const res = await authFetch(`/api/v1/admin/listings/${selected.id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: rejectReason }),
    });
    if (res.ok) {
      toast('E’lon rad etildi', 'info');
      setRejectModalOpen(false);
      setRejectReason('');
      setSelected(null);
      void load();
    } else {
      toast('Sababni to‘g‘ri kiriting', 'error');
    }
  };

  const updateStatus = async (id: number, nextStatus: string) => {
    const res = await authFetch(`/api/v1/admin/listings/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      toast('Holat yangilandi', 'success');
      setSelected(null);
      void load();
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
            {(
              [
                ['ALL', 'Barchasi', 'Ham sotish (SELL), ham sotib olish (BUY) e’lonlarini ko‘rsatadi.'],
                ['SELL', 'Akkaunt sotish', 'Faqat rasmli va sotuv narxiga ega sotuvchi e’lonlarini ko‘rsatadi.'],
                ['BUY', 'Akkaunt sotib olish', 'Faqat rasmsiz, budjet va talab ko‘rsatilgan xaridor e’lonlarini ko‘rsatadi.'],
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
                <HelpButton page="E’lonlar" section="E’lon turi filtri" elementType="MENU" field={label} fieldKey={`ca_list_type_${k}`} description={desc} />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1.5 w-full lg:w-72">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ID, nom yoki talab bo‘yicha qidirish..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <HelpButton page="E’lonlar" section="Qidiruv" elementType="INPUT" field="E’lon qidirish" fieldKey="ca_list_search" description="E’lon kodi (masalan EF-0001), sarlavhasi yoki xaridor talabi bo‘yicha jadvalni tezkor filtrlaydi." />
          </div>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1 w-fit">
          {(
            [
              ['ALL', 'Hammasi', 'Tenantdagi barcha e’lonlarni holatidan qat’i nazar ko‘rsatadi.'],
              ['PENDING_MODERATION', 'Moderatsiya', 'Admin tasdig‘ini kutayotgan yoki kanalga joylashda xatolik bergan e’lonlar.'],
              ['ACTIVE', 'Faol', 'Tasdiqlanib kanal va WebApp’da ko‘rinayotgan e’lonlar.'],
              ['SOLD', 'Yakunlangan / Sotilgan', 'Sotilgan yoki yakunlangan deb belgilangan arxiv e’lonlar.'],
              ['REJECTED', 'Rad etilgan', 'Moderatsiyadan o‘tmagan va sababi ko‘rsatilgan e’lonlar.'],
            ] as const
          ).map(([k, label, desc]) => (
            <div
              key={k}
              className={`inline-flex items-center gap-0.5 rounded-md pr-1 ${
                status === k ? 'bg-white dark:bg-slate-950 shadow-sm' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => setStatus(k)}
                className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  status === k
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
              <HelpButton page="E’lonlar" section="Holat filtrlari" elementType="MENU" field={label} fieldKey={`ca_list_tab_${k}`} description={desc} />
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        {loading ? (
          <div className="p-6"><TableSkeleton rows={5} /></div>
        ) : rows.length === 0 ? (
          <div className="p-6"><EmptyState title="E’lonlar topilmadi" description="Tanlangan filtr bo‘yicha hech qanday e’lon yo‘q." /></div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3.5"><ColLabel label="E’lon" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_item" description="E’lon rasmi, sarlavhasi, noyob kodi va turi (Sotish yoki Olish)." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Egasi" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_owner" description="E’lon joylagan foydalanuvchining ismi va Telegram username." /></th>
                <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Narx / Budjet" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_price" description="Sotish e’lonida sotuv narxi (yoki Faqat obmen), sotib olish e’lonida xaridor budjeti ko‘rsatiladi." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Ulanish / Talab" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_links" description="SELL e’lonida ulangan platformalar, BUY e’lonida ixtiyoriy talablar ko‘rsatiladi." /></th>
                <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Komissiya" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_fee" description="Narx tariflari bo‘yicha serverda hisoblangan e’lon joylash to‘lovi." /></th>
                <th className="px-4 py-3.5"><ColLabel label="Holat" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_status" description="E’lonning joriy bosqichi: Moderatsiya, Faol, Sotilgan / Yakunlangan, Rad etilgan." /></th>
                <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Boshqaruv" page="E’lonlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_list_col_manage" description="E’lonni batafsil ko‘rish, tahrirlash, tasdiqlash yoki rad etish oynasini ochish." /></th>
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
                        <div className="flex h-11 w-14 rounded-md shrink-0 items-center justify-center bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-300 border border-sky-200/70 dark:border-sky-900/60">
                          <ShoppingCart className="h-5 w-5" />
                        </div>
                      ) : (
                        <div className="relative h-11 w-14 rounded-md overflow-hidden shrink-0 bg-slate-100 dark:bg-slate-800">
                          <ImageWithFallback
                            src={l.images[0] || ''}
                            alt={l.title}
                            className="h-full w-full object-cover"
                          />
                          {l.images.length > 1 && (
                            <span className="absolute bottom-0.5 right-0.5 inline-flex items-center gap-0.5 rounded bg-slate-950/80 px-1 py-0.2 text-[9px] font-mono font-semibold text-white">
                              <Images className="h-2.5 w-2.5" />
                              {l.images.length}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[240px]">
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
                    <p>{l.ownerName}</p>
                    <p className="text-slate-500 font-mono">{l.ownerUsername ? `@${l.ownerUsername}` : '—'}</p>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {isBuy ? (
                      <span className="text-sky-700 dark:text-sky-300">Budjet: {formatUzs(l.priceUzs)}</span>
                    ) : l.exchangeOnly ? (
                      'Faqat obmen'
                    ) : (
                      formatUzs(l.priceUzs)
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500 whitespace-nowrap">
                    {isBuy
                      ? [
                          l.teamStrength ? `OVR ≥ ${l.teamStrength}` : null,
                          l.googleLinked ? 'Google kerak' : null,
                          l.gameCenterLinked ? 'GC kerak' : null,
                          l.exchangeAllowed ? 'Obmen ok' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Erkin talab'
                      : `${l.googleLinked ? 'Google ✓' : 'Google —'} · ${l.gameCenterLinked ? 'GC ✓' : 'GC —'}`}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                    {formatUzs(l.feeUzs)}
                  </td>
                  <td className="px-4 py-3.5 text-xs font-medium whitespace-nowrap">
                    <span className={statusTextColor(l.status)}>
                      {isBuy && l.status === 'SOLD'
                        ? 'Yakunlangan'
                        : LISTING_STATUS_LABEL[l.status] || l.status}
                    </span>
                    {l.lastPublishError && l.status === 'PENDING_MODERATION' && (
                      <p className="text-[11px] font-normal text-rose-600 dark:text-rose-400 truncate max-w-[160px]">
                        Kanal xatosi
                      </p>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openListing(l)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Ko‘rish
                      </button>
                      <HelpButton page="E’lonlar" section="Amallar" elementType="BUTTON" field="Ko‘rish" fieldKey="ca_list_btn_view" description="E’lon ma’lumotlari, kanal xatosi va moderatsiya tugmalarini ochadi." />
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Detail & Moderation Modal */}
      <Modal
        open={Boolean(selected) && !rejectModalOpen && !editModalOpen}
        title={selected ? `${selected.listingCode} · ${selected.title}` : ''}
        onClose={() => setSelected(null)}
        maxWidth="max-w-xl"
      >
        {selected && (
          <div className="space-y-4">
            {selected.type === 'BUY' ? (
              <div className="flex items-center gap-2 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/30 px-3.5 py-2.5 text-xs font-medium text-sky-800 dark:text-sky-200">
                <ShoppingCart className="h-4 w-4 shrink-0" />
                <span>Akkaunt sotib olish (BUY) — rasm talab qilinmaydi, kanalga matnli e’lon sifatida chiqadi.</span>
              </div>
            ) : (
              <>
                <ListingImageGallery images={selected.images} alt={selected.title} className="h-60" />
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>Rasmlarni boshqarish (yuklash / tartiblash / o‘chirish)</span>
                    <HelpButton
                      page="E’lonlar"
                      section="Moderatsiya oynasi"
                      elementType="INPUT"
                      field="E’lon rasmlari"
                      fieldKey="ca_list_images_manage"
                      description="E’lonning haqiqiy rasmlarini (1–8 ta) ko‘rish, yangisini qo‘shish, o‘chirish va asosiy rasm tartibini o‘zgartirish imkonini beradi. Kanalga barcha rasmlar albom qilib yuboriladi."
                    />
                  </div>
                  <ServerImageUploader
                    listingId={selected.id}
                    items={
                      selected.imageItems ||
                      selected.images.map((url, idx) => ({
                        id: idx,
                        url,
                        mimeType: 'image/jpeg',
                        fileName: null,
                        fileSize: 0,
                        sortOrder: idx,
                        isBinary: false,
                      }))
                    }
                    fetchFn={authFetch}
                    onChange={(nextItems) => {
                      const urls = nextItems.map((i) => i.url);
                      setSelected((prev) =>
                        prev ? { ...prev, imageItems: nextItems, images: urls } : null,
                      );
                      setRows((prev) =>
                        prev.map((row) =>
                          row.id === selected.id
                            ? { ...row, imageItems: nextItems, images: urls }
                            : row,
                        ),
                      );
                    }}
                    onNotify={(msg, type) => toast(msg, type || 'info')}
                  />
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-3 text-xs border-y border-slate-100 dark:border-slate-800 py-3">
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
              <div><span className="text-slate-500">E’lon to‘lovi:</span> <span className="font-mono">{formatUzs(selected.feeUzs)}</span></div>
              <div><span className="text-slate-500">Murojaat:</span> <span className="font-mono">{selected.ownerUsername ? `@${selected.ownerUsername}` : selected.ownerName}</span></div>
              <div><span className="text-slate-500">{selected.type === 'BUY' ? 'Min OVR:' : 'Jamoa kuchi:'}</span> <span className="font-mono">{selected.teamStrength || '—'}</span></div>
              <div>
                <span className="text-slate-500">Google:</span>{' '}
                {selected.type === 'BUY'
                  ? selected.googleLinked
                    ? 'Kerak'
                    : 'Farqi yo‘q'
                  : selected.googleLinked
                    ? 'Ulangan'
                    : 'Ulanmagan'}
              </div>
              <div>
                <span className="text-slate-500">Game Center:</span>{' '}
                {selected.type === 'BUY'
                  ? selected.gameCenterLinked
                    ? 'Kerak'
                    : 'Farqi yo‘q'
                  : selected.gameCenterLinked
                    ? 'Ulangan'
                    : 'Ulanmagan'}
              </div>
              <div>
                <span className="text-slate-500">Obmen:</span>{' '}
                {selected.type === 'BUY'
                  ? selected.exchangeAllowed
                    ? 'Qabul qilinadi'
                    : 'Faqat sotib olish'
                  : selected.exchangeAllowed || selected.exchangeOnly
                    ? 'Mavjud'
                    : 'Yo‘q'}
              </div>
              <div><span className="text-slate-500">Sana:</span> <span className="font-mono">{formatShortDate(selected.createdAt)}</span></div>
              {selected.telegramMessageId && (
                <div><span className="text-slate-500">Post ID:</span> <span className="font-mono">{selected.telegramMessageId}</span></div>
              )}
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                {selected.type === 'BUY' ? 'Xaridor talabi' : 'Tavsif'}
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {selected.description}
              </p>
            </div>
            {selected.rejectReason && (
              <p className="text-xs text-rose-600 dark:text-rose-400">Rad etish sababi: {selected.rejectReason}</p>
            )}
            {publishError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-3 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Kanalga joylashtirilmadi</p>
                  <p className="mt-0.5">{publishError}</p>
                  <p className="mt-1 text-rose-600/80 dark:text-rose-400/80">
                    E’lon moderatsiya holatida saqlandi. Muammo bartaraf etilgach qayta urinib ko‘ring.
                  </p>
                </div>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openEditModal(selected)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Tahrirlash
                </button>
                <HelpButton contextKey="ca.listings.edit" />
              </div>
              {selected.status === 'PENDING_MODERATION' && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={() => approve(selected.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    {publishError ? 'Qayta joylash' : 'Tasdiqlash'}
                  </button>
                  <HelpButton contextKey="ca.listings.approve" />
                </div>
              )}
              {selected.status !== 'REJECTED' && selected.status !== 'DELETED' && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setRejectModalOpen(true)}
                    className="rounded-lg border border-rose-300 dark:border-rose-800 px-3.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    Rad etish
                  </button>
                  <HelpButton contextKey="ca.listings.reject" />
                </div>
              )}
              {selected.status === 'ACTIVE' && (
                selected.type === 'BUY' ? (
                  <div className="inline-flex items-center gap-1">
                    <button type="button" onClick={() => updateStatus(selected.id, 'SOLD')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium">
                      Yakunlangan
                    </button>
                    <HelpButton page="E’lonlar" section="Moderatsiya oynasi" elementType="BUTTON" field="Yakunlangan" fieldKey="ca_list_mark_buy_done" description="Xaridor e’lonini yakunlangan deb belgilab arxivga o‘tkazadi." />
                  </div>
                ) : (
                  <>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => updateStatus(selected.id, 'SOLD')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium">
                        Sotilgan
                      </button>
                      <HelpButton page="E’lonlar" section="Moderatsiya oynasi" elementType="BUTTON" field="Sotilgan" fieldKey="ca_list_mark_sold" description="E’lonni sotilgan deb belgilab faol ro‘yxatdan arxivga o‘tkazadi." />
                    </div>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => updateStatus(selected.id, 'EXCHANGED')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium">
                        Obmen qilingan
                      </button>
                      <HelpButton page="E’lonlar" section="Moderatsiya oynasi" elementType="BUTTON" field="Obmen qilingan" fieldKey="ca_list_mark_exchanged" description="Akkaunt almashtirilganini qayd etib e’lonni arxivlaydi." />
                    </div>
                  </>
                )
              )}
              <div className="inline-flex items-center gap-1">
                <button type="button" onClick={() => updateStatus(selected.id, 'DELETED')} className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs text-slate-500">
                  O‘chirish
                </button>
                <HelpButton page="E’lonlar" section="Moderatsiya oynasi" elementType="BUTTON" field="O‘chirish" fieldKey="ca_list_mark_deleted" description="E’lon holatini DELETED ga o‘zgartirib foydalanuvchilardan yashiradi." />
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={editModalOpen} title="E’lonni tahrirlash" onClose={() => setEditModalOpen(false)} maxWidth="max-w-lg">
        <form onSubmit={saveEdit} className="space-y-4">
          {editForm.type !== 'BUY' && (
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Sarlavha</span>
                <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="INPUT" field="Sarlavha" fieldKey="ca_edit_title" description="Kanal va WebApp’da ko‘rinadigan e’lon nomi." validation="Kamida 4 ta belgi." />
              </label>
              <input
                required
                minLength={4}
                value={editForm.title}
                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Tur</span>
                <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="SELECT" field="E’lon turi" fieldKey="ca_edit_type" description="Sotish (SELL) yoki sotib olish (BUY) e’lonini belgilaydi." />
              </label>
              <select
                value={editForm.type}
                onChange={(e) => {
                  const nextType = e.target.value === 'BUY' ? 'BUY' : 'SELL';
                  setEditForm({
                    ...editForm,
                    type: nextType,
                    exchangeOnly: nextType === 'BUY' ? false : editForm.exchangeOnly,
                  });
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="SELL">Akkaunt sotish</option>
                <option value="BUY">Akkaunt sotib olish</option>
              </select>
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>{editForm.type === 'BUY' ? 'Min OVR (ixtiyoriy)' : 'Jamoa kuchi'}</span>
                <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="INPUT" field="Jamoa kuchi" fieldKey="ca_edit_strength" description="eFootball jamoasining umumiy reytingi (masalan 3150)." validation="1000–4000 oralig‘ida." />
              </label>
              <input
                type="number"
                min={1000}
                max={4000}
                value={editForm.teamStrength}
                onChange={(e) => setEditForm({ ...editForm, teamStrength: e.target.value })}
                placeholder="3150"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>{editForm.type === 'BUY' ? 'Budjet (so‘m)' : 'Narx (so‘m)'}</span>
              <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="INPUT" field="Narx / Budjet (so‘m)" fieldKey="ca_edit_price" description="SELL e’lonida sotuv narxi (Faqat obmen bo‘lsa 0), BUY e’lonida musbat budjet summasi." />
            </label>
            <input
              type="number"
              min={editForm.type === 'BUY' ? 1 : 0}
              required={editForm.type === 'BUY'}
              disabled={editForm.type !== 'BUY' && editForm.exchangeOnly}
              value={editForm.type !== 'BUY' && editForm.exchangeOnly ? 0 : editForm.priceUzs}
              onChange={(e) => setEditForm({ ...editForm, priceUzs: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono disabled:opacity-50"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editForm.googleLinked} onChange={(e) => setEditForm({ ...editForm, googleLinked: e.target.checked })} />
                {editForm.type === 'BUY' ? 'Google kerak (ixtiyoriy)' : 'Google ulangan'}
              </label>
              <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="CHECKBOX" field="Google" fieldKey="ca_edit_google" description="SELL uchun Google ulanganligini, BUY uchun Google talab qilinishini bildiradi." />
            </div>
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editForm.gameCenterLinked} onChange={(e) => setEditForm({ ...editForm, gameCenterLinked: e.target.checked })} />
                {editForm.type === 'BUY' ? 'Game Center kerak (ixtiyoriy)' : 'Game Center ulangan'}
              </label>
              <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="CHECKBOX" field="Game Center" fieldKey="ca_edit_gc" description="SELL uchun Game Center ulanganligini, BUY uchun iOS talabini bildiradi." />
            </div>
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editForm.exchangeAllowed} onChange={(e) => setEditForm({ ...editForm, exchangeAllowed: e.target.checked })} />
                {editForm.type === 'BUY' ? 'Obmen qabul qilinadi (ixtiyoriy)' : 'Obmen mavjud'}
              </label>
              <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="CHECKBOX" field="Obmen" fieldKey="ca_edit_exchange" description="Almashtirish (obmen) varianti mavjudligini ko‘rsatadi." />
            </div>
            {editForm.type !== 'BUY' && (
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editForm.exchangeOnly} onChange={(e) => setEditForm({ ...editForm, exchangeOnly: e.target.checked })} />
                  Faqat obmen
                </label>
                <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="CHECKBOX" field="Faqat obmen" fieldKey="ca_edit_exchange_only" description="Belgilansa, narx o‘chiriladi va e’lon faqat almashtirish uchun joylanadi." />
              </div>
            )}
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>{editForm.type === 'BUY' ? 'Qanday akkaunt kerak? (Talab)' : 'Tavsif'}</span>
              <HelpButton page="E’lonlar" section="E’lonni tahrirlash" elementType="INPUT" field="Tavsif / Talab" fieldKey="ca_edit_desc" description="SELL e’lonida akkaunt tavsifi, BUY e’lonida xaridorga qanday akkaunt kerakligi matni." />
            </label>
            <textarea
              rows={4}
              required={editForm.type === 'BUY'}
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          {selected && editForm.type !== 'BUY' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>Rasmlarni tahrirlash (1–8 ta)</span>
                <HelpButton
                  page="E’lonlar"
                  section="E’lonni tahrirlash"
                  elementType="INPUT"
                  field="E’lon rasmlari"
                  fieldKey="ca_edit_images"
                  description="Haqiqiy JPEG, PNG, WebP yoki GIF rasmlarni yuklash, o‘chirish va tartiblash."
                />
              </div>
              <ServerImageUploader
                listingId={selected.id}
                items={
                  selected.imageItems ||
                  selected.images.map((url, idx) => ({
                    id: idx,
                    url,
                    mimeType: 'image/jpeg',
                    fileName: null,
                    fileSize: 0,
                    sortOrder: idx,
                    isBinary: false,
                  }))
                }
                fetchFn={authFetch}
                onChange={(nextItems) => {
                  const urls = nextItems.map((i) => i.url);
                  setSelected((prev) =>
                    prev ? { ...prev, imageItems: nextItems, images: urls } : null,
                  );
                  setRows((prev) =>
                    prev.map((row) =>
                      row.id === selected.id
                        ? { ...row, imageItems: nextItems, images: urls }
                        : row,
                    ),
                  );
                }}
                onNotify={(msg, type) => toast(msg, type || 'info')}
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditModalOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs">Bekor qilish</button>
            <button type="submit" disabled={editSaving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500">
              {editSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Saqlash
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={rejectModalOpen} title="E’lonni rad etish sababi" onClose={() => setRejectModalOpen(false)}>
        <form onSubmit={reject} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Rad etish sababi</span>
              <HelpButton page="E’lonlar" section="Rad etish oynasi" elementType="INPUT" field="Rad etish sababi" fieldKey="ca_reject_reason" description="E’lon egasiga bot orqali yuboriladigan izoh. Sababni aniq yozing." validation="Kamida 3 ta belgi." />
            </label>
            <textarea
              required
              minLength={3}
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Masalan: Akkaunt tarkibi rasmi to‘liq ko‘rinmagan."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRejectModalOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs">Bekor qilish</button>
            <button type="submit" className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500">Rad etishni tasdiqlash</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ==================== 3. DYNAMIC PRICING TIERS ====================
function PricingTiersView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [tiers, setTiers] = useState<Array<{ id: number; minPriceUzs: number; maxPriceUzs: number; feeUzs: number; isActive: boolean }>>([]);
  const [minP, setMinP] = useState('');
  const [maxP, setMaxP] = useState('');
  const [fee, setFee] = useState('');

  const load = useCallback(async () => {
    const res = await authFetch('/api/v1/admin/pricing-tiers');
    if (res.ok) {
      const d = (await res.json()) as { tiers: typeof tiers };
      setTiers(d.tiers);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const addTier = async (e: FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/v1/admin/pricing-tiers', {
      method: 'POST',
      body: JSON.stringify({
        minPriceUzs: Number(minP),
        maxPriceUzs: Number(maxP),
        feeUzs: Number(fee),
        isActive: true,
        sortOrder: tiers.length + 1,
      }),
    });
    const d = (await res.json()) as { error?: string };
    if (res.ok) {
      toast('Yangi tarif qo‘shildi', 'success');
      setMinP(''); setMaxP(''); setFee('');
      void load();
    } else {
      toast(d.error || 'Tarif qo‘shib bo‘lmadi', 'error');
    }
  };

  const remove = async (id: number) => {
    const res = await authFetch(`/api/v1/admin/pricing-tiers/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast('Tarif o‘chirildi', 'info');
      void load();
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center gap-1.5 mb-1">
          <h2 className="font-display text-base font-semibold">Yangi narx diapazoni</h2>
          <HelpButton page="Narx tariflari" section="Yangi narx diapazoni" elementType="SECTION" field="Yangi narx diapazoni" fieldKey="ca_pricing_add_section" description="Akkaunt narxiga qarab avtomatik e’lon to‘lovini belgilaydigan tarif qo‘shish formasi." />
        </div>
        <p className="text-xs text-slate-500 mb-4">Bir-birini qoplaydigan diapazonlar backend tomonidan bloklanadi. Komissiya faqat serverda hisoblanadi.</p>
        <form onSubmit={addTier} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              <span>Minimal summa</span>
              <HelpButton contextKey="ca.pricing.min_amount" currentValue={minP} />
            </label>
            <input type="number" required value={minP} onChange={(e) => setMinP(e.target.value)} placeholder="Minimal narx (so‘m)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              <span>Maksimal summa</span>
              <HelpButton contextKey="ca.pricing.max_amount" currentValue={maxP} />
            </label>
            <input type="number" required value={maxP} onChange={(e) => setMaxP(e.target.value)} placeholder="Maksimal narx (so‘m)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              <span>Xizmat haqi</span>
              <HelpButton contextKey="ca.pricing.fee" currentValue={fee} />
            </label>
            <input type="number" required value={fee} onChange={(e) => setFee(e.target.value)} placeholder="E’lon to‘lovi (so‘m)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
          </div>
          <button type="submit" className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 h-[38px]">
            <Plus className="h-4 w-4" /> Qo‘shish
          </button>
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            <tr>
              <th className="px-5 py-3.5"><ColLabel label="Akkaunt narxi oralig‘i" page="Narx tariflari" section="Tariflar jadvali" elementType="TABLE_COLUMN" fieldKey="ca_pricing_col_range" description="Tarif amal qiladigan minimal va maksimal akkaunt narxi oralig‘i." /></th>
              <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="E’lon to‘lovi" page="Narx tariflari" section="Tariflar jadvali" elementType="TABLE_COLUMN" fieldKey="ca_pricing_col_fee" description="Ushbu oraliqdagi e’lon uchun foydalanuvchidan olinadigan xizmat haqi." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Holat" page="Narx tariflari" section="Tariflar jadvali" elementType="TABLE_COLUMN" fieldKey="ca_pricing_col_status" description="Tarif hozir faol yoki o‘chirilganligini ko‘rsatadi." /></th>
              <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Amal" page="Narx tariflari" section="Tariflar jadvali" elementType="TABLE_COLUMN" fieldKey="ca_pricing_col_action" description="Tarif qatorini o‘chirish tugmasi." /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {tiers.map((t) => (
              <tr key={t.id}>
                <td className="px-5 py-3.5 font-mono tabular-nums">
                  {formatUzs(t.minPriceUzs)} – {formatUzs(t.maxPriceUzs)}
                </td>
                <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums">
                  {formatUzs(t.feeUzs)}
                </td>
                <td className="px-4 py-3.5 text-xs text-emerald-700 dark:text-emerald-400">
                  {t.isActive ? 'Faol' : 'O‘chirilgan'}
                </td>
                <td className="px-5 py-3.5 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button type="button" onClick={() => remove(t.id)} className="text-rose-600 hover:text-rose-700 p-1.5" aria-label="Tarifni o‘chirish">
                      <Trash2 className="h-4 w-4" />
                    </button>
                    <HelpButton page="Narx tariflari" section="Amal" elementType="BUTTON" field="Tarifni o‘chirish" fieldKey="ca_pricing_delete" description="Tanlangan narx diapazonini o‘chiradi. Eski e’lonlarning to‘lovlari o‘zgarmaydi." />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 4. USERS & LEDGER ====================
function UsersView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [users, setUsers] = useState<Array<{ id: number; telegramId: string; username: string | null; firstName: string; lastName: string | null; phone: string | null; status: string; balanceUzs: number; listingsCount: number; createdAt: string }>>([]);
  const [search, setSearch] = useState('');
  const [adjustUser, setAdjustUser] = useState<(typeof users)[number] | null>(null);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const res = await authFetch(`/api/v1/admin/users?search=${encodeURIComponent(search)}`);
    if (res.ok) {
      const d = (await res.json()) as { users: typeof users };
      setUsers(d.users);
    }
  }, [authFetch, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustUser) return;
    const res = await authFetch(`/api/v1/admin/users/${adjustUser.id}/adjust-balance`, {
      method: 'POST',
      body: JSON.stringify({ amountUzs: Number(delta), reason }),
    });
    const d = (await res.json()) as { error?: string };
    if (res.ok) {
      toast('Balans ledger yozuvi bilan yangilandi', 'success');
      setAdjustUser(null); setDelta(''); setReason('');
      void load();
    } else {
      toast(d.error || 'Balansni yangilab bo‘lmadi', 'error');
    }
  };

  const toggleBlock = async (u: (typeof users)[number]) => {
    const act = u.status === 'ACTIVE' ? 'block' : 'unblock';
    const res = await authFetch(`/api/v1/admin/users/${u.id}/${act}`, { method: 'POST' });
    if (res.ok) {
      toast(act === 'block' ? 'Foydalanuvchi bloklandi' : 'Blokdan chiqarildi', 'info');
      void load();
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1.5 max-w-sm">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ism, username yoki Telegram ID..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm" />
        </div>
        <HelpButton page="Foydalanuvchilar" section="Qidiruv" elementType="INPUT" field="Foydalanuvchi qidirish" fieldKey="ca_users_search" description="Bot foydalanuvchisini ismi, @username yoki Telegram ID bo‘yicha tez topadi." />
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            <tr>
              <th className="px-5 py-3.5"><ColLabel label="Foydalanuvchi" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_name" description="Foydalanuvchining Telegram ismi va username." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Telegram ID" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_tgid" description="Foydalanuvchining o‘zgarmas raqamli Telegram identifikatori." /></th>
              <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Balans" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_balance" description="Ledger yozuvlari asosida hisoblangan ichki hamyon balansi." /></th>
              <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="E’lonlar" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_listings" description="Foydalanuvchi joylagan jami e’lonlar soni." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Holat" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_status" description="Foydalanuvchi botdan foydalana olishini (Faol / Bloklangan) ko‘rsatadi." /></th>
              <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Amallar" page="Foydalanuvchilar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_users_col_actions" description="Balansni qo‘lda o‘zgartirish yoki foydalanuvchini bloklash tugmalari." /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-5 py-3.5">
                  <p className="font-medium">{u.firstName} {u.lastName || ''}</p>
                  <p className="font-mono text-xs text-slate-500">{u.username ? `@${u.username}` : '—'}</p>
                </td>
                <td className="px-4 py-3.5 font-mono text-xs tabular-nums">{u.telegramId}</td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium">{formatUzs(u.balanceUzs)}</td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">{u.listingsCount}</td>
                <td className={`px-4 py-3.5 text-xs font-medium ${statusTextColor(u.status)}`}>
                  {u.status === 'ACTIVE' ? 'Faol' : 'Bloklangan'}
                </td>
                <td className="px-5 py-3.5 text-right">
                  <div className="inline-flex items-center gap-2">
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => setAdjustUser(u)} className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap">
                        Balans ±
                      </button>
                      <HelpButton contextKey="ca.users.balance_adjust" />
                    </div>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => toggleBlock(u)} className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap">
                        {u.status === 'ACTIVE' ? 'Bloklash' : 'Ochish'}
                      </button>
                      <HelpButton page="Foydalanuvchilar" section="Amallar" elementType="BUTTON" field="Bloklash / Ochish" fieldKey="ca_users_toggle_block" description="Foydalanuvchiga botda yangi e’lon joylashni taqiqlaydi yoki qayta ruxsat beradi." />
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(adjustUser)} title={`Balansni o‘zgartirish: ${adjustUser?.firstName || ''}`} onClose={() => setAdjustUser(null)}>
        <form onSubmit={handleAdjust} className="space-y-4">
          <p className="text-xs text-slate-500">Joriy balans: <span className="font-mono font-semibold">{formatUzs(adjustUser?.balanceUzs)}</span>. Qo‘shish uchun musbat, ayirish uchun manfiy qiymat kiriting.</p>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Summa o‘zgarishi (± so‘m)</span>
              <HelpButton page="Foydalanuvchilar" section="Balansni o‘zgartirish" elementType="INPUT" field="Summa o‘zgarishi" fieldKey="ca_users_delta" description="Qo‘shish uchun musbat (masalan 15000), yechish uchun manfiy (-5000) qiymat kiriting." />
            </label>
            <input type="number" required value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="Masalan: 15000 yoki -5000" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Sabab (audit uchun majburiy)</span>
              <HelpButton page="Foydalanuvchilar" section="Balansni o‘zgartirish" elementType="INPUT" field="Balans o‘zgartirish sababi" fieldKey="ca_users_reason" description="Moliyaviy audit (ledger) jurnaliga yoziladigan izoh. Masalan: Qaytarish yoki Bonus." validation="Kamida 3 ta belgi." />
            </label>
            <input type="text" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Sabab (ledger audit uchun majburiy)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjustUser(null)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs">Bekor qilish</button>
            <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white">Saqlash</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ==================== 5. PAYMENTS ====================
function PaymentsView({
  authFetch,
  toast,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
  wsSeq: number;
}) {
  const [data, setData] = useState<{
    hamyonStatus: { configured: boolean; mode: string; endpointHost: string | null };
    orders: Array<{ id: number; orderCode: string; paymentType: string; uniqueAmountUzs: number; status: string; userLabel: string; providerTxId: string | null; createdAt: string }>;
  } | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/v1/admin/payments');
    if (res.ok) setData(await res.json());
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  const reconcile = async (orderId: number, decision: 'APPROVE' | 'REJECT') => {
    const res = await authFetch(`/api/v1/admin/payments/${orderId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    const d = (await res.json()) as { error?: string };
    if (res.ok) {
      toast(decision === 'APPROVE' ? 'To‘lov tasdiqlandi va ledger yangilandi' : 'Buyurtma rad etildi', 'success');
      void load();
    } else {
      toast(d.error || 'Amal bajarilmadi', 'error');
    }
  };

  if (!data) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>
            Hamyon API holati:{' '}
            <strong className={data.hamyonStatus.configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
              {data.hamyonStatus.configured ? 'Jonli ulanish faol' : 'API kalitlari kiritilmagan — qo‘lda tekshirish rejimi'}
            </strong>
          </span>
          <HelpButton page="To‘lovlar" section="Hamyon API holati" elementType="STAT" field="Hamyon API holati" fieldKey="ca_pay_hamyon_status" description="Avtomatik to‘lov tekshiruvi Super Admin tomonidan sozlanganmi yoki qo‘lda tasdiqlash rejimi ishlayotganini ko‘rsatadi." />
        </span>
        <span className="text-slate-400">Hamyon API kalitlari faqat Super Admin tomonidan boshqariladi.</span>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            <tr>
              <th className="px-5 py-3.5"><ColLabel label="Buyurtma" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_order" description="To‘lov buyurtmasining noyob kodi va yaratilgan vaqti." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Foydalanuvchi" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_user" description="To‘lov qilayotgan Telegram foydalanuvchisi." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Tur" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_type" description="To‘lov maqsadi: Balans to‘ldirish yoki E’lon to‘lovi." /></th>
              <th className="px-4 py-3.5 text-right"><ColLabel align="right" label="Summa" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_amount" description="Avtomatik aniqlash uchun ajratilgan aniq to‘lov summasi." /></th>
              <th className="px-4 py-3.5"><ColLabel label="Holat" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_status" description="Buyurtma holati: Kutilmoqda, To‘landi yoki Rad etilgan." /></th>
              <th className="px-5 py-3.5 text-right"><ColLabel align="right" label="Tekshirish" page="To‘lovlar" section="Jadval ustunlari" elementType="TABLE_COLUMN" fieldKey="ca_pay_col_actions" description="To‘lovni qo‘lda tasdiqlash (ledger yangilanadi) yoki rad etish amallari." /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.orders.map((o) => (
              <tr key={o.id}>
                <td className="px-5 py-3.5">
                  <p className="font-mono text-xs font-semibold">{o.orderCode}</p>
                  <p className="font-mono text-[11px] text-slate-500">{formatDateTime(o.createdAt)}</p>
                </td>
                <td className="px-4 py-3.5 text-xs">{o.userLabel}</td>
                <td className="px-4 py-3.5 text-xs text-slate-500">
                  {o.paymentType === 'BALANCE_TOPUP' ? 'Balans to‘ldirish' : 'E’lon to‘lovi'}
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium">{formatUzs(o.uniqueAmountUzs)}</td>
                <td className={`px-4 py-3.5 text-xs font-medium ${statusTextColor(o.status)}`}>
                  {PAYMENT_STATUS_LABEL[o.status] || o.status}
                </td>
                <td className="px-5 py-3.5 text-right">
                  {o.status !== 'PAID' && o.status !== 'FAILED' && (
                    <div className="inline-flex items-center gap-1.5">
                      <button type="button" onClick={() => reconcile(o.id, 'APPROVE')} className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500">
                        Tasdiqlash
                      </button>
                      <HelpButton contextKey="ca.payments.manual_confirm" />
                      <button type="button" onClick={() => reconcile(o.id, 'REJECT')} className="rounded-md border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-xs text-rose-600">
                        Rad etish
                      </button>
                      <HelpButton page="To‘lovlar" section="Amallar" elementType="BUTTON" field="To‘lovni rad etish" fieldKey="ca_pay_reject" description="Kutilayotgan to‘lov buyurtmasini bekor qiladi va balansga pul qo‘shilmaydi." />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 6. DYNAMIC TELEGRAM SOZLAMALARI & GARANT ADMINLAR ====================
interface GuarantorRow {
  id: number;
  name: string;
  telegramUsername: string;
  telegramId: string | null;
  profileUrl: string;
  isActive: boolean;
  sortOrder: number;
}

function TelegramSettingsView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [loading, setLoading] = useState(true);
  const [savingChannel, setSavingChannel] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [botInfo, setBotInfo] = useState<{
    botName: string;
    botUsername: string;
    status: string;
    isVerifiedLive: boolean;
    webhookActive: boolean;
  } | null>(null);
  const [channelMeta, setChannelMeta] = useState<{
    channelUsername: string;
    targetChannelId: string;
    channelVerified: boolean;
    channelVerifiedAt: string | null;
    listingFooterText: string;
  }>({
    channelUsername: '',
    targetChannelId: '',
    channelVerified: false,
    channelVerifiedAt: null,
    listingFooterText: '',
  });
  const [guarantors, setGuarantors] = useState<GuarantorRow[]>([]);
  const [guarantorModalOpen, setGuarantorModalOpen] = useState(false);
  const [editingGuarantor, setEditingGuarantor] = useState<GuarantorRow | null>(null);
  const [gSaving, setGSaving] = useState(false);
  const [gForm, setGForm] = useState({
    name: '',
    telegramUsername: '',
    telegramId: '',
    profileUrl: '',
    isActive: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/admin/telegram-settings');
      if (res.ok) {
        const d = (await res.json()) as {
          channel: {
            channelUsername: string | null;
            targetChannelId: string | null;
            channelVerified: boolean;
            channelVerifiedAt: string | null;
            listingFooterText?: string;
          };
          bot: typeof botInfo;
          guarantors: GuarantorRow[];
        };
        setChannelMeta({
          channelUsername: d.channel.channelUsername || '',
          targetChannelId: d.channel.targetChannelId || '',
          channelVerified: Boolean(d.channel.channelVerified),
          channelVerifiedAt: d.channel.channelVerifiedAt,
          listingFooterText: d.channel.listingFooterText || '',
        });
        setBotInfo(d.bot);
        setGuarantors(d.guarantors || []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveChannel = async (e: FormEvent) => {
    e.preventDefault();
    setSavingChannel(true);
    setVerifyError(null);
    try {
      const res = await authFetch('/api/v1/admin/telegram-settings', {
        method: 'PUT',
        body: JSON.stringify({
          channelUsername: channelMeta.channelUsername.trim() || null,
          targetChannelId: channelMeta.targetChannelId.trim() || null,
        }),
      });
      const d = (await res.json()) as { error?: string; message?: string; channel?: { channelUsername: string | null; targetChannelId: string | null; channelVerified: boolean; channelVerifiedAt: string | null } };
      if (res.ok && d.channel) {
        setChannelMeta((prev) => ({
          ...prev,
          channelUsername: d.channel!.channelUsername || '',
          targetChannelId: d.channel!.targetChannelId || '',
          channelVerified: d.channel!.channelVerified,
          channelVerifiedAt: d.channel!.channelVerifiedAt,
        }));
        toast(d.message || 'Kanal sozlamalari saqlandi.', 'success');
      } else {
        toast(d.error || 'Saqlashda xatolik.', 'error');
      }
    } finally {
      setSavingChannel(false);
    }
  };

  const verifyChannel = async () => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await authFetch('/api/v1/admin/telegram-settings/verify', {
        method: 'POST',
        body: JSON.stringify({
          channelUsername: channelMeta.channelUsername.trim() || undefined,
          targetChannelId: channelMeta.targetChannelId.trim() || undefined,
        }),
      });
      const d = (await res.json()) as {
        ok?: boolean;
        canPost?: boolean;
        channelId?: string | null;
        channelUsername?: string | null;
        channelVerified?: boolean;
        channelVerifiedAt?: string | null;
        message?: string;
        error?: string;
      };
      if (res.ok && d.ok && d.canPost) {
        setChannelMeta((prev) => ({
          ...prev,
          targetChannelId: d.channelId || prev.targetChannelId,
          channelUsername: d.channelUsername || prev.channelUsername,
          channelVerified: true,
          channelVerifiedAt: d.channelVerifiedAt || new Date().toISOString(),
        }));
        toast(d.message || 'Kanal muvaffaqiyatli tekshirildi.', 'success');
      } else {
        const msg = d.error || 'Botda post joylash huquqi yo‘q.';
        setVerifyError(msg);
        setChannelMeta((prev) => ({ ...prev, channelVerified: false, channelVerifiedAt: null }));
        toast(msg, 'error');
      }
    } finally {
      setVerifying(false);
    }
  };

  const openAddGuarantor = () => {
    setEditingGuarantor(null);
    setGForm({ name: '', telegramUsername: '', telegramId: '', profileUrl: '', isActive: true });
    setGuarantorModalOpen(true);
  };

  const openEditGuarantor = (g: GuarantorRow) => {
    setEditingGuarantor(g);
    setGForm({
      name: g.name,
      telegramUsername: g.telegramUsername,
      telegramId: g.telegramId || '',
      profileUrl: g.profileUrl || '',
      isActive: g.isActive,
    });
    setGuarantorModalOpen(true);
  };

  const saveGuarantor = async (e: FormEvent) => {
    e.preventDefault();
    setGSaving(true);
    try {
      const url = editingGuarantor
        ? `/api/v1/admin/guarantors/${editingGuarantor.id}`
        : '/api/v1/admin/guarantors';
      const method = editingGuarantor ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          name: gForm.name,
          telegramUsername: gForm.telegramUsername,
          telegramId: gForm.telegramId.trim() || null,
          profileUrl: gForm.profileUrl.trim() || null,
          isActive: gForm.isActive,
        }),
      });
      const d = (await res.json()) as { error?: string };
      if (res.ok) {
        toast(editingGuarantor ? 'Garant admin yangilandi.' : 'Garant admin qo‘shildi.', 'success');
        setGuarantorModalOpen(false);
        void load();
      } else {
        toast(d.error || 'Saqlashda xatolik.', 'error');
      }
    } finally {
      setGSaving(false);
    }
  };

  const toggleGuarantor = async (g: GuarantorRow) => {
    const res = await authFetch(`/api/v1/admin/guarantors/${g.id}/toggle`, { method: 'POST' });
    if (res.ok) {
      toast(g.isActive ? 'Garant nofaol qilindi.' : 'Garant faollashtirildi.', 'info');
      void load();
    } else {
      toast('Holatni o‘zgartirib bo‘lmadi.', 'error');
    }
  };

  const moveGuarantor = async (index: number, direction: -1 | 1) => {
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= guarantors.length) return;
    const copy = [...guarantors];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(nextIdx, 0, moved);
    setGuarantors(copy);
    const res = await authFetch('/api/v1/admin/guarantors/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds: copy.map((item) => item.id) }),
    });
    if (res.ok) {
      const d = (await res.json()) as { guarantors: GuarantorRow[] };
      setGuarantors(d.guarantors);
      toast('Tartib yangilandi.', 'success');
    } else {
      toast('Tartibni saqlab bo‘lmadi.', 'error');
      void load();
    }
  };

  const deleteGuarantor = async (id: number) => {
    const res = await authFetch(`/api/v1/admin/guarantors/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast('Garant admin o‘chirildi.', 'info');
      void load();
    }
  };

  const activeGuarantors = guarantors.filter((g) => g.isActive);

  if (loading) return <TableSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      {/* Row 1: Read-only Bot Username + Primary Channel Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <h2 className="font-display text-base font-semibold">Tenant bot ma’lumoti</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Bot username Super Admin biriktirgan token orqali Telegram <span className="font-mono">getMe</span> API dan avtomatik olinadi va bu yerdan tahrirlanmaydi.
            </p>
            <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs pt-2">
              <div className="flex justify-between py-2.5 gap-2">
                <dt className="flex items-center gap-1 text-slate-500">
                  <span>Bot username</span>
                  <HelpButton contextKey="ca.telegram.bot_username" currentValue={botInfo?.botUsername ? `@${botInfo.botUsername}` : ''} />
                </dt>
                <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {botInfo?.botUsername ? `@${botInfo.botUsername}` : 'Biriktirilmagan'}
                </dd>
              </div>
              <div className="flex justify-between py-2.5 gap-2">
                <dt className="flex items-center gap-1 text-slate-500">
                  <span>Bot nomi</span>
                  <HelpButton page="Telegram sozlamalari" section="Tenant bot ma’lumoti" elementType="STAT" field="Bot nomi" fieldKey="ca_tg_bot_name" description="Telegram @BotFather’da belgilangan botning ko‘rinadigan nomi." />
                </dt>
                <dd className="font-medium truncate">{botInfo?.botName || '—'}</dd>
              </div>
              <div className="flex justify-between py-2.5 gap-2">
                <dt className="flex items-center gap-1 text-slate-500">
                  <span>Token holati</span>
                  <HelpButton page="Telegram sozlamalari" section="Tenant bot ma’lumoti" elementType="STAT" field="Token holati" fieldKey="ca_tg_token_status" description="Bot tokeni Telegram getMe API orqali jonli tasdiqlanganligini bildiradi." />
                </dt>
                <dd className={botInfo?.isVerifiedLive ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                  {botInfo?.isVerifiedLive ? 'Jonli tasdiqlangan' : 'Tasdiqlanmagan'}
                </dd>
              </div>
            </dl>
          </div>
          <p className="text-[11px] text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
            Faqat o‘qish uchun (read-only). Tokenni yangilash kerak bo‘lsa Super Admin bilan bog‘laning.
          </p>
        </div>

        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold">Asosiy Telegram kanal</h2>
              <p className="text-xs text-slate-500 mt-1">
                Kanal username yoki numeric ID kiriting. Post joylashdan oldin botning kanalga post joylash huquqi tekshirilishi shart.
              </p>
            </div>
            <div className="text-right text-xs">
              <p className={channelMeta.channelVerified ? 'text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5 justify-end' : 'text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1.5 justify-end'}>
                {channelMeta.channelVerified ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
                {channelMeta.channelVerified ? 'Tasdiqlangan' : 'Tekshirilmagan'}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {channelMeta.channelVerifiedAt
                  ? `Oxirgi tekshiruv: ${formatDateTime(channelMeta.channelVerifiedAt)}`
                  : 'Hali tekshirilmagan'}
              </p>
            </div>
          </div>

          <form onSubmit={saveChannel} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                  <span>Kanal username</span>
                  <HelpButton contextKey="ca.telegram.channel_username" currentValue={channelMeta.channelUsername} />
                </label>
                <input
                  value={channelMeta.channelUsername}
                  onChange={(e) => setChannelMeta({ ...channelMeta, channelUsername: e.target.value })}
                  placeholder="@kanalingiz_username"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                  <span>Kanal ID (Telegram)</span>
                  <HelpButton contextKey="ca.telegram.channel_id" currentValue={channelMeta.targetChannelId} />
                </label>
                <input
                  value={channelMeta.targetChannelId}
                  onChange={(e) => setChannelMeta({ ...channelMeta, targetChannelId: e.target.value })}
                  placeholder="-100..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs border-y border-slate-100 dark:border-slate-800 py-3">
              <div className="flex items-center gap-1">
                <span className="text-slate-500">Kanal holati:</span>{' '}
                <span className="font-medium">
                  {channelMeta.targetChannelId || channelMeta.channelUsername ? 'Sozlangan' : 'Kanal sozlanmagan'}
                </span>
                <HelpButton page="Telegram sozlamalari" section="Asosiy kanal" elementType="STAT" field="Kanal holati" fieldKey="ca_tg_ch_status" description="E’lonlar joylanadigan kanal username yoki ID kiritilganligini ko‘rsatadi." />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-slate-500">Bot post joylash huquqi:</span>{' '}
                <span className={channelMeta.channelVerified ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'font-medium text-slate-600 dark:text-slate-300'}>
                  {channelMeta.channelVerified ? 'Ruxsat berilgan' : 'Tasdiqlanmagan'}
                </span>
                <HelpButton page="Telegram sozlamalari" section="Asosiy kanal" elementType="STAT" field="Bot post joylash huquqi" fieldKey="ca_tg_can_post" description="Bot kanalga admin qilingan va xabar joylash ruxsati bor-yo‘qligini bildiradi." />
              </div>
            </div>

            {verifyError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-3 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{verifyError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1">
                <button
                  type="submit"
                  disabled={savingChannel}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
                >
                  {savingChannel && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Sozlamalarni saqlash
                </button>
                <HelpButton page="Telegram sozlamalari" section="Asosiy kanal" elementType="BUTTON" field="Sozlamalarni saqlash" fieldKey="ca_tg_save_channel" description="Kiritilgan kanal username yoki ID qiymatini tenant bazasiga saqlaydi." />
              </div>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={verifyChannel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 dark:border-emerald-500 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-60"
                >
                  {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Kanalni tekshirish
                </button>
                <HelpButton contextKey="ca.telegram.verify_channel" />
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Row 2: Guarantor Admins CRUD + Live Post Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="font-display text-base font-semibold">Garant adminlar</h2>
                <HelpButton contextKey="ca.telegram.guarantors" />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                E’lon postida faqat faol garant adminlar belgilangan tartibda ko‘rsatiladi.
              </p>
            </div>
            <button
              type="button"
              onClick={openAddGuarantor}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Plus className="h-3.5 w-3.5" /> Qo‘shish
            </button>
          </div>

          {guarantors.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Garant adminlar mavjud emas"
                description="Kanalga e’lon joylashtirish uchun kamida bitta faol garant admin qo‘shing."
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {guarantors.map((g, idx) => (
                <div key={g.id} className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs tabular-nums text-slate-400 w-5">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {g.name}
                      </p>
                      <p className="font-mono text-xs text-slate-500 truncate">
                        {g.telegramUsername}
                        {g.telegramId ? ` · ID: ${g.telegramId}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-xs font-medium mr-1 ${g.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}>
                      {g.isActive ? 'Faol' : 'Nofaol'}
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveGuarantor(idx, -1)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                      aria-label="Yuqoriga"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === guarantors.length - 1}
                      onClick={() => moveGuarantor(idx, 1)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                      aria-label="Pastga"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleGuarantor(g)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      aria-label="Holatni almashtirish"
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditGuarantor(g)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      aria-label="Tahrirlash"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteGuarantor(g.id)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      aria-label="O‘chirish"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <HelpButton page="Telegram sozlamalari" section="Garant admin amallari" elementType="BUTTON" field="Tartib / Yoqish / Tahrirlash / O‘chirish" fieldKey="ca_tg_g_actions" description="Strelkalar postdagi tartibni o‘zgartiradi, quvvat tugmasi faol/nofaol qiladi, qalam tahrirlaydi, savatcha o‘chiradi." />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Dynamic Post Preview */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center gap-1.5">
            <h2 className="font-display text-base font-semibold">Post ko‘rinishi (namuna)</h2>
            <HelpButton page="Telegram sozlamalari" section="Post ko‘rinishi" elementType="SECTION" field="Post ko‘rinishi (namuna)" fieldKey="ca_tg_preview" description="Tasdiqlangan e’lon Telegram kanalida qanday ko‘rinishda chiqishining jonli namunasi." />
          </div>
          <p className="text-xs text-slate-500">
            Kanalga yuboriladigan real post ushbu tenant sozlamalari asosida avtomatik shakllantiriladi.
          </p>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs space-y-2.5 leading-relaxed">
            <p className="font-bold text-sm">#SOTILADI</p>
            <div className="space-y-0.5">
              <p>💵 <span className="font-semibold">Narx:</span> 390 000 so‘m</p>
              <p>🔄 <span className="font-semibold">Obmen ko‘rish:</span> Yo‘q</p>
              <p>⚠️ <span className="font-semibold">Google &amp; Game Center:</span> Toza</p>
              <p>☎️ <span className="font-semibold">Murojaat:</span> <span className="text-slate-500">Username mavjud emas</span></p>
            </div>
            <div className="space-y-1">
              <p>📝 <span className="font-semibold">Qo‘shilgan ma’lumot:</span></p>
              <blockquote className="rounded-r-lg border-l-4 border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-slate-700 dark:text-slate-300">
                Akaunt haqida qo‘shimcha izoh shu yerda chiqadi...
              </blockquote>
            </div>
            <blockquote className="rounded-r-lg border-l-4 border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2.5 space-y-2 text-slate-800 dark:text-slate-200">
              <div className="space-y-0.5">
                <p className="font-bold">♻️ OLDI SOTDI GARANT ADMINLAR</p>
                {activeGuarantors.length === 0 ? (
                  <p className="text-amber-700 dark:text-amber-400 italic">Garant adminlar biriktirilmagan.</p>
                ) : (
                  activeGuarantors.map((g) => (
                    <p key={g.id}>
                      ▪️{' '}
                      <a
                        href={g.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-700 dark:text-emerald-400 font-mono hover:underline"
                      >
                        {g.telegramUsername}
                      </a>
                    </p>
                  ))
                )}
              </div>
              <div className="space-y-0.5">
                <p className="font-bold">🔻 ELON BERISH UCHUN BOTIMIZ</p>
                <p className="font-mono text-emerald-700 dark:text-emerald-400">
                  {botInfo?.botUsername ? `@${botInfo.botUsername.replace(/^@+/, '')}` : 'Bot biriktirilmagan'}
                </p>
              </div>
            </blockquote>
          </div>
        </div>
      </div>

      {/* Add/Edit Guarantor Modal */}
      <Modal
        open={guarantorModalOpen}
        title={editingGuarantor ? 'Garant adminni tahrirlash' : 'Yangi garant admin qo‘shish'}
        onClose={() => setGuarantorModalOpen(false)}
      >
        <form onSubmit={saveGuarantor} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Ism</span>
              <HelpButton page="Telegram sozlamalari" section="Garant admin qo‘shish" elementType="INPUT" field="Garant ismi" fieldKey="ca_g_name" description="E’lon postida garant admin sifatida ko‘rsatiladigan ism." />
            </label>
            <input
              required
              minLength={2}
              value={gForm.name}
              onChange={(e) => setGForm({ ...gForm, name: e.target.value })}
              placeholder="Masalan: Rasmiy garant"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Telegram username</span>
                <HelpButton page="Telegram sozlamalari" section="Garant admin qo‘shish" elementType="INPUT" field="Telegram username" fieldKey="ca_g_username" description="Mijozlar murojaat qilishi uchun garantning @username manzili." />
              </label>
              <input
                required
                value={gForm.telegramUsername}
                onChange={(e) => setGForm({ ...gForm, telegramUsername: e.target.value })}
                placeholder="@username"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Telegram ID (ixtiyoriy)</span>
                <HelpButton page="Telegram sozlamalari" section="Garant admin qo‘shish" elementType="INPUT" field="Telegram ID" fieldKey="ca_g_tgid" description="Garantning raqamli Telegram ID si (ixtiyoriy, qo‘shimcha identifikatsiya uchun)." />
              </label>
              <input
                value={gForm.telegramId}
                onChange={(e) => setGForm({ ...gForm, telegramId: e.target.value })}
                placeholder="123456789"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Profil havolasi (ixtiyoriy)</span>
              <HelpButton page="Telegram sozlamalari" section="Garant admin qo‘shish" elementType="INPUT" field="Profil havolasi" fieldKey="ca_g_url" description="Bo‘sh qoldirilsa, username asosida avtomatik https://t.me/... havola yaratiladi." />
            </label>
            <input
              value={gForm.profileUrl}
              onChange={(e) => setGForm({ ...gForm, profileUrl: e.target.value })}
              placeholder="https://t.me/..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={gForm.isActive}
                onChange={(e) => setGForm({ ...gForm, isActive: e.target.checked })}
              />
              Faol (postlarda ko‘rsatilsin)
            </label>
            <HelpButton page="Telegram sozlamalari" section="Garant admin qo‘shish" elementType="CHECKBOX" field="Faol holati" fieldKey="ca_g_active" description="Belgilansa, ushbu garant barcha yangi kanal e’lonlarida ko‘rsatiladi." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setGuarantorModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={gSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              {gSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Saqlash
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ==================== 7. BROADCAST ====================
function BroadcastView({
  authFetch,
  toast,
  wsEvent,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
  wsEvent: { event: string; payload: Record<string, unknown>; seq: number } | null;
}) {
  const [campaigns, setCampaigns] = useState<Array<{ id: number; title: string; messageText: string; status: string; totalCount: number; sentCount: number; failedCount: number; createdAt: string }>>([]);
  const [form, setForm] = useState({ title: '', messageText: '', buttonLabel: '', buttonUrl: '' });

  const load = useCallback(async () => {
    const res = await authFetch('/api/v1/admin/broadcasts');
    if (res.ok) setCampaigns(((await res.json()) as { campaigns: typeof campaigns }).campaigns);
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load, wsEvent?.seq]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/v1/admin/broadcasts', { method: 'POST', body: JSON.stringify(form) });
    if (res.ok) {
      toast('Broadcast kampaniya ishga tushirildi', 'success');
      setForm({ title: '', messageText: '', buttonLabel: '', buttonUrl: '' });
      void load();
    } else {
      toast('Broadcast yuborishda xatolik', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center gap-1.5 mb-4">
          <h2 className="font-display text-base font-semibold">Yangi broadcast xabar</h2>
          <HelpButton page="Broadcast" section="Yangi kampaniya" elementType="SECTION" field="Yangi broadcast xabar" fieldKey="ca_bc_section" description="Ushbu botning barcha faol foydalanuvchilariga bir vaqtning o‘zida xabar yuborish vositasi." />
        </div>
        <form onSubmit={send} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Kampaniya nomi</span>
              <HelpButton page="Broadcast" section="Yangi kampaniya" elementType="INPUT" field="Kampaniya nomi" fieldKey="ca_bc_title" description="Tarixda oson topish uchun ichki sarlavha (foydalanuvchilarga ko‘rinmaydi)." />
            </label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Kampaniya nomi" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Xabar matni</span>
              <HelpButton page="Broadcast" section="Yangi kampaniya" elementType="INPUT" field="Xabar matni" fieldKey="ca_bc_text" description="Bot foydalanuvchilariga Telegram orqali yuboriladigan asosiy matn." />
            </label>
            <textarea required rows={4} value={form.messageText} onChange={(e) => setForm({ ...form, messageText: e.target.value })} placeholder="Foydalanuvchilarga yuboriladigan xabar matni..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Tugma matni (ixtiyoriy)</span>
                <HelpButton page="Broadcast" section="Yangi kampaniya" elementType="INPUT" field="Tugma matni" fieldKey="ca_bc_btn_label" description="Xabar ostida chiqadigan inline tugma yozuvi." />
              </label>
              <input value={form.buttonLabel} onChange={(e) => setForm({ ...form, buttonLabel: e.target.value })} placeholder="Tugma matni (ixtiyoriy)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Tugma havolasi (ixtiyoriy)</span>
                <HelpButton page="Broadcast" section="Yangi kampaniya" elementType="INPUT" field="Tugma havolasi" fieldKey="ca_bc_btn_url" description="Inline tugma bosilganda ochiladigan URL manzil (https://...)." />
              </label>
              <input value={form.buttonUrl} onChange={(e) => setForm({ ...form, buttonUrl: e.target.value })} placeholder="https://t.me/... (ixtiyoriy)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">Yuborishni boshlash</button>
            <HelpButton contextKey="common.broadcast.send" />
          </div>
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
        <div className="px-5 py-3 flex items-center gap-1.5">
          <h3 className="font-display text-sm font-semibold">Yuborilgan kampaniyalar tarixi</h3>
          <HelpButton page="Broadcast" section="Tarix" elementType="SECTION" field="Kampaniyalar tarixi" fieldKey="ca_bc_history" description="Oldin yuborilgan broadcast xabarlar, muvaffaqiyatli va xatolik bilan tugagan soni." />
        </div>
        {campaigns.length === 0 ? (
          <div className="p-6"><EmptyState title="Tarix bo‘sh" description="Hali hech qanday broadcast yuborilmagan." /></div>
        ) : (
          campaigns.map((c) => (
            <div key={c.id} className="p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium text-sm">{c.title}</p>
                <p className="text-xs text-slate-500 line-clamp-1">{c.messageText}</p>
              </div>
              <div className="text-right text-xs font-mono tabular-nums">
                <span className={statusTextColor(c.status)}>{c.status}</span>
                <p className="text-slate-500">{c.sentCount}/{c.totalCount} yuborildi · {c.failedCount} xatolik</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ==================== 8. CLIENT SETTINGS & PROFILE ====================
function ClientSettingsView({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const { user, tenant } = useAuth();
  const [settings, setSettings] = useState({
    marketplaceTitle: '',
    botDescription: '',
    welcomeMessage: '',
    cardNumber: '',
    cardHolder: '',
    bankName: '',
    listingFooterText: '',
  });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [sessions, setSessions] = useState<Array<{ id: string; ipAddress: string | null; userAgent: string | null; createdAt: string; isCurrent: boolean }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    authFetch('/api/v1/admin/settings')
      .then((r) => r.json())
      .then((d: { settings?: typeof settings }) => {
        if (d.settings) {
          setSettings({
            marketplaceTitle: d.settings.marketplaceTitle || '',
            botDescription: d.settings.botDescription || '',
            welcomeMessage: d.settings.welcomeMessage || '',
            cardNumber: d.settings.cardNumber || '',
            cardHolder: d.settings.cardHolder || '',
            bankName: d.settings.bankName || '',
            listingFooterText: d.settings.listingFooterText || '',
          });
        }
      });
    authFetch('/api/v1/auth/sessions')
      .then((r) => r.json())
      .then((d: { sessions?: typeof sessions }) => setSessions(d.sessions || []));
  }, [authFetch]);

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/v1/admin/settings', { method: 'PUT', body: JSON.stringify(settings) });
      if (res.ok) toast('Sozlamalar saqlandi', 'success');
      else toast('Saqlashda xatolik', 'error');
    } finally {
      setSaving(false);
    }
  };

  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.newPassword !== pw.confirm) {
      toast('Yangi parollar mos kelmadi', 'error');
      return;
    }
    const res = await authFetch('/api/v1/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: pw.currentPassword, newPassword: pw.newPassword }),
    });
    const d = (await res.json()) as { error?: string; message?: string };
    if (res.ok) {
      toast(d.message || 'Parol yangilandi', 'success');
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
    } else {
      toast(d.error || 'Parolni almashtirib bo‘lmadi', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center gap-1.5 mb-4">
          <h2 className="font-display text-base font-semibold">Marketplace va karta sozlamalari</h2>
          <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="SECTION" field="Marketplace va karta sozlamalari" fieldKey="ca_set_card_section" description="Bot va WebApp’da ko‘rinadigan marketplace nomi, salomlashuv matni va to‘lov kartasi ma’lumotlari." />
        </div>
        <form onSubmit={saveSettings} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Marketplace nomi</span>
                <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="INPUT" field="Marketplace nomi" fieldKey="ca_set_title" description="WebApp sarlavhasi va bot xabarlarida ko‘rsatiladigan brend nomi." />
              </label>
              <input value={settings.marketplaceTitle} onChange={(e) => setSettings({ ...settings, marketplaceTitle: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Bank nomi</span>
                <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="INPUT" field="Bank nomi" fieldKey="ca_set_bank" description="To‘lov ko‘rsatmasida chiqadigan bank yoki karta turi nomi (masalan: Uzcard / Humo)." />
              </label>
              <input value={settings.bankName} onChange={(e) => setSettings({ ...settings, bankName: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Karta raqami</span>
                <HelpButton contextKey="ca.settings.card_number" currentValue={settings.cardNumber} />
              </label>
              <input value={settings.cardNumber} onChange={(e) => setSettings({ ...settings, cardNumber: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
                <span>Karta egasi</span>
                <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="INPUT" field="Karta egasi" fieldKey="ca_set_holder" description="To‘lov qilayotgan foydalanuvchi tasdiqlashi uchun karta egasining ism-familiyasi." />
              </label>
              <input value={settings.cardHolder} onChange={(e) => setSettings({ ...settings, cardHolder: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>Salomlashuv matni</span>
              <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="INPUT" field="Salomlashuv matni" fieldKey="ca_set_welcome" description="Foydalanuvchi botga /start bosganda yuboriladigan birinchi xabar." />
            </label>
            <textarea rows={2} value={settings.welcomeMessage} onChange={(e) => setSettings({ ...settings, welcomeMessage: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium mb-1">
              <span>E’lon ostidagi standart matn</span>
              <HelpButton page="Sozlamalar va profil" section="Marketplace sozlamalari" elementType="INPUT" field="E’lon ostidagi standart matn" fieldKey="ca_set_footer" description="Kanalga joylanadigan har bir e’lon postining pastki qismiga avtomatik qo‘shiladigan eslatma." />
            </label>
            <textarea rows={2} value={settings.listingFooterText} onChange={(e) => setSettings({ ...settings, listingFooterText: e.target.value })} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Saqlash
          </button>
        </form>
      </div>

      <div className="space-y-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-3">
            <h2 className="font-display text-base font-semibold">Profil</h2>
            <HelpButton page="Sozlamalar va profil" section="Profil" elementType="SECTION" field="Admin profili" fieldKey="ca_set_profile" description="Sizning login, rol, biriktirilgan Telegram bot va obuna muddati ma’lumotlari (faqat o‘qish)." />
          </div>
          <dl className="space-y-2 text-xs">
            <div className="flex justify-between"><dt className="text-slate-500">Ism</dt><dd className="font-medium">{user?.fullName}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Login</dt><dd className="font-mono">{user?.login}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Rol</dt><dd className="font-mono">{user?.role}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Bot</dt><dd className="font-mono">@{tenant?.botUsername || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Obuna tugashi</dt><dd className="font-mono tabular-nums">{formatShortDate(tenant?.subscriptionEndsAt)}</dd></div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-3">
            <h2 className="font-display text-base font-semibold">Parolni almashtirish</h2>
            <HelpButton page="Sozlamalar va profil" section="Parolni almashtirish" elementType="SECTION" field="Parolni almashtirish" fieldKey="ca_set_pw" description="Joriy parolni tasdiqlab yangi shaxsiy parol o‘rnatish bo‘limi (kamida 8 belgi)." />
          </div>
          <form onSubmit={changePw} className="space-y-3">
            <input type="password" required value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} placeholder="Joriy parol" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            <input type="password" required minLength={8} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} placeholder="Yangi parol" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            <input type="password" required value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} placeholder="Yangi parolni tasdiqlang" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            <button type="submit" className="w-full rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-semibold text-white">Yangilash</button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-1.5 mb-3">
            <h2 className="font-display text-base font-semibold">Aktiv sessiyalar ({sessions.length})</h2>
            <HelpButton page="Sozlamalar va profil" section="Aktiv sessiyalar" elementType="SECTION" field="Aktiv sessiyalar" fieldKey="ca_set_sessions" description="Akkauntingizga kirilgan barcha qurilmalar ro‘yxati. Shubhali sessiyani Yopish tugmasi bilan tugating." />
          </div>
          <div className="space-y-2 text-xs">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 last:border-0">
                <div>
                  <p className="font-mono">{s.ipAddress || 'IP'} {s.isCurrent ? '· Joriy' : ''}</p>
                  <p className="text-slate-500">{formatDateTime(s.createdAt)}</p>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={async () => {
                      await authFetch(`/api/v1/auth/sessions/${s.id}`, { method: 'DELETE' });
                      setSessions((prev) => prev.filter((x) => x.id !== s.id));
                    }}
                    className="text-rose-600 hover:underline"
                  >
                    Yopish
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
