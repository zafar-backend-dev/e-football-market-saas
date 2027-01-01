import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  Calculator,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Eye,
  FolderOpen,
  Gamepad2,
  Loader2,
  Moon,
  Pencil,
  PlusCircle,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Store,
  Sun,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  EmptyState,
  ImageWithFallback,
  Modal,
  ToastHost,
  useToasts,
} from '../components/ui.tsx';
import {
  ListingImageGallery,
  LocalImageUploader,
  ServerImageUploader,
  useLocalMediaPreviewController,
  type ListingImageItem,
} from '../components/ImageUploader.tsx';
import {
  PaymentExperience,
  type PaymentListingSummary,
  type PaymentOrderView,
} from '../components/PaymentExperience.tsx';
import {
  MarketplaceBottomNavigation,
  MarketplaceCardSkeleton,
  MarketplaceCategoryFilter,
  MarketplaceListingCard,
  MarketplaceSearch,
} from '../components/webapp/MarketplaceCards.tsx';
import {
  ListingTypeSelector,
  LiveListingPreviewCard,
  PaymentSummaryCard,
} from '../components/webapp/ListingEditorComponents.tsx';
import { MediaLightbox } from '../components/webapp/MediaLightbox.tsx';
import { MyListingCard } from '../components/webapp/MyListingCard.tsx';
import { WebAppHelpButton } from '../components/webapp/WebAppHelpButton.tsx';
import { WEBAPP_HELP_COPY } from '../components/webapp/webapp-tokens.ts';
import {
  getExchangeBadgeLabel,
  normalizeExchangeState,
  toggleExchangeAllowed,
  toggleExchangeOnly,
} from '../lib/exchange.ts';
import {
  detectMimeTypeFromFile,
  isServerAcceptedImageMime,
} from '../lib/media-url.ts';
import {
  formatDateTime,
  formatUzs,
  PAYMENT_STATUS_LABEL,
  statusTextColor,
} from '../lib/format.ts';

interface PublicTenant {
  id: number;
  slug: string;
  name: string;
  botUsername: string | null;
}

interface MarketplaceListing {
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
  ownerName?: string;
  ownerUsername?: string | null;
  images: string[];
  imageItems?: ListingImageItem[];
  feeUzs?: number;
  status: string;
  createdAt: string;
}

type WebAppOrder = PaymentOrderView;

interface TelegramWebAppInstance {
  ready?: () => void;
  expand?: () => void;
  close?: () => void;
  initData?: string;
  initDataUnsafe?: {
    start_param?: string;
  };
  colorScheme?: 'light' | 'dark';
  themeParams?: {
    bg_color?: string;
    text_color?: string;
    hint_color?: string;
    button_color?: string;
    button_text_color?: string;
    secondary_bg_color?: string;
  };
  BackButton?: {
    show?: () => void;
    hide?: () => void;
    onClick?: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
  MainButton?: {
    setText?: (text: string) => void;
    show?: () => void;
    hide?: () => void;
    enable?: () => void;
    disable?: () => void;
    showProgress?: (leaveActive?: boolean) => void;
    hideProgress?: () => void;
    onClick?: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  };
  safeAreaInset?: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
  };
  contentSafeAreaInset?: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
  };
  onEvent?: (eventType: string, eventHandler: () => void) => void;
  offEvent?: (eventType: string, eventHandler: () => void) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppInstance;
    };
  }
}

type WebTab = 'home' | 'add' | 'mine' | 'balance' | 'admins' | 'prices' | 'payment';
type MineFilter = 'ALL' | 'PENDING' | 'ACTIVE' | 'WAITING_PAY' | 'CLOSED';

const EDITABLE_STATUSES = new Set(['DRAFT', 'PENDING_PAYMENT', 'READY_TO_SUBMIT', 'PENDING_MODERATION', 'REJECTED']);
const CANCELLABLE_STATUSES = new Set(['DRAFT', 'PENDING_PAYMENT', 'READY_TO_SUBMIT', 'PENDING_MODERATION', 'ACTIVE', 'REJECTED']);
const OPEN_PAYMENT_STATUSES = new Set([
  'PENDING',
  'WAITING',
  'PREPARE',
  'CREATED',
  'VERIFYING',
  'CANCEL_REQUESTED',
]);
const TOPUP_PRESETS = [10000, 25000, 50000, 100000];

function resolveTabFromQuery(raw: string | null): WebTab | null {
  switch ((raw || '').trim().toLowerCase()) {
    case 'home':
    case 'market':
      return 'home';
    case 'add':
      return 'add';
    case 'my':
    case 'mine':
    case 'my_listings':
      return 'mine';
    case 'balance':
      return 'balance';
    case 'admins':
      return 'admins';
    case 'prices':
      return 'prices';
    case 'payment':
    case 'pay':
      return 'payment';
    default:
      return null;
  }
}

function parsePositiveInt(raw: string | null | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const TECHNICAL_WEBAPP_ERROR_RE =
  /hamyon|provider|provayder|gateway|\bapi\b|anti[\s-]?collision|payment[\s_-]?id|providertxid|tx[\s_-]?id|webhook|stack|sql/i;

function sanitizeUserPaymentError(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || TECHNICAL_WEBAPP_ERROR_RE.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function parseStartParamPaymentHint(raw: string | null | undefined): {
  isStandalone: boolean;
  orderId: number | null;
  listingId: number | null;
} {
  const value = (raw || '').trim();
  if (!value) return { isStandalone: false, orderId: null, listingId: null };
  const lower = value.toLowerCase();

  const pairMatch = /^pay[-_](\d+)[-_](\d+)$/.exec(lower);
  if (pairMatch) {
    return {
      isStandalone: true,
      orderId: parsePositiveInt(pairMatch[1]),
      listingId: parsePositiveInt(pairMatch[2]),
    };
  }
  const listingMatch = /^(?:pay[-_])?listing[-_](\d+)$/.exec(lower);
  if (listingMatch) {
    return {
      isStandalone: true,
      orderId: null,
      listingId: parsePositiveInt(listingMatch[1]),
    };
  }
  const orderMatch = /^(?:pay|order|pay[-_]order)[-_](\d+)$/.exec(lower);
  if (orderMatch) {
    return {
      isStandalone: true,
      orderId: parsePositiveInt(orderMatch[1]),
      listingId: null,
    };
  }
  if (lower === 'pay' || lower === 'payment') {
    return { isStandalone: true, orderId: null, listingId: null };
  }
  return { isStandalone: false, orderId: null, listingId: null };
}

export default function WebAppMarketplace() {
  const { slug } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAuth();
  const { toasts, push, dismiss } = useToasts();

  const initialQueryTab = resolveTabFromQuery(searchParams.get('tab'));
  const rawPayFlag = (searchParams.get('pay') || '').trim().toLowerCase();
  const hasPayFlag = rawPayFlag === '1' || rawPayFlag === 'true';
  const rawStartParam =
    searchParams.get('startapp') ||
    searchParams.get('start_param') ||
    window.Telegram?.WebApp?.initDataUnsafe?.start_param ||
    '';

  const standaloneHint = useMemo(() => {
    const startHint = parseStartParamPaymentHint(rawStartParam);
    const qOrderId = parsePositiveInt(searchParams.get('orderId'));
    const qListingId = parsePositiveInt(searchParams.get('listingId'));
    const isPaymentDeepLink =
      hasPayFlag ||
      startHint.isStandalone ||
      (initialQueryTab === 'payment' && Boolean(qOrderId || qListingId));
    return {
      isStandalone: isPaymentDeepLink,
      orderId: qOrderId ?? startHint.orderId,
      listingId: qListingId ?? startHint.listingId,
    };
  }, [rawStartParam, searchParams, hasPayFlag, initialQueryTab]);

  const standalonePaymentMode = standaloneHint.isStandalone;
  const queryOrderId = standaloneHint.orderId;
  const highlightListingId = standaloneHint.listingId;

  const [tenants, setTenants] = useState<PublicTenant[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>(slug || '');
  const [tab, setTab] = useState<WebTab>(
    standalonePaymentMode ? 'payment' : (initialQueryTab ?? 'home'),
  );

  // Memory-only session token (NEVER persisted in localStorage or URL query string!)
  const [sessionToken, setSessionToken] = useState<string>('');
  const [authStatus, setAuthStatus] = useState<'checking' | 'authenticated' | 'browser' | 'error'>('checking');
  const [authError, setAuthError] = useState<string>('');
  const [blockedState, setBlockedState] = useState<{ code: string; message: string } | null>(null);

  const [bootstrap, setBootstrap] = useState<{
    tenant: { id: number; slug: string; name: string };
    bot: { id: number; botName: string; botUsername: string; menuButtonText?: string; menuButtonActive?: boolean } | null;
    settings: {
      marketplaceTitle: string;
      botDescription: string;
      bannerUrl: string;
      cardNumber: string;
      cardHolder: string;
      bankName: string;
      listingFooterText: string;
      ownerName?: string;
      ownerUsername?: string;
      ownerContactUrl: string;
    } | null;
    tiers: Array<{ id: number; minPriceUzs: number; maxPriceUzs: number; feeUzs: number }>;
    guarantors: Array<{ id: number; name: string; telegramUsername: string; profileUrl: string }>;
    hamyonStatus: { configured: boolean; mode: string };
  } | null>(null);

  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [listingsTotal, setListingsTotal] = useState(0);
  const [listingsPage, setListingsPage] = useState(1);
  const [listingsHasMore, setListingsHasMore] = useState(false);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [listingsError, setListingsError] = useState<string | null>(null);
  const listingsAbortRef = useRef<AbortController | null>(null);
  const listingsSeqRef = useRef(0);
  const [filterType, setFilterType] = useState<'ALL' | 'SELL' | 'BUY'>('ALL');
  const [search, setSearch] = useState('');
  const [onlyExchange, setOnlyExchange] = useState(false);
  const [selectedListing, setSelectedListing] = useState<MarketplaceListing | null>(null);

  const [meData, setMeData] = useState<{
    authenticated: boolean;
    isTelegramVerified: boolean;
    user: { id: number; telegramId?: string; firstName: string; lastName?: string | null; username: string | null } | null;
    balanceUzs: number;
    listings: MarketplaceListing[];
    ledger: Array<{ id: number; entryType: string; amountUzs: number; balanceAfterUzs: number; reason: string; createdAt: string }>;
    orders: WebAppOrder[];
  } | null>(null);

  // Listing submission form state
  const [form, setForm] = useState({
    type: 'SELL' as 'SELL' | 'BUY',
    title: '',
    price: '',
    exchangeAllowed: true,
    exchangeOnly: false,
    googleLinked: false,
    gameCenterLinked: false,
    teamStrength: '3120',
    description: '',
    paymentMethod: 'HAMYON' as 'BALANCE' | 'HAMYON',
  });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const buildAuthHeadersRef = useRef<(extra?: Record<string, string>) => HeadersInit>(() => ({}));
  const mediaUploadEndpoint =
    activeSlug && meData?.authenticated
      ? `/api/v1/webapp/${activeSlug}/media/upload`
      : null;
  const localMediaController = useLocalMediaPreviewController(selectedFiles, {
    uploadEndpoint: mediaUploadEndpoint,
    getUploadHeaders: () => buildAuthHeadersRef.current(),
  });
  const localMedia = localMediaController.items;
  const previewUrl = localMedia[0]?.localPreview || localMedia[0]?.url || '';
  const [addMode, setAddMode] = useState<'edit' | 'preview'>('edit');
  const formRef = useRef<HTMLFormElement | null>(null);
  const submittingRef = useRef(false);
  const submitListingRef = useRef<() => Promise<void>>(async () => {});
  const [calculatedFee, setCalculatedFee] = useState<number | null>(null);
  const [feeLoading, setFeeLoading] = useState(false);
  const [feeError, setFeeError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const hasTelegramMainButton = useMemo(
    () =>
      Boolean(
        window.Telegram?.WebApp?.initData &&
          window.Telegram?.WebApp?.MainButton?.show &&
          window.Telegram?.WebApp?.MainButton?.hide &&
          window.Telegram?.WebApp?.MainButton?.setText &&
          window.Telegram?.WebApp?.MainButton?.onClick &&
          window.Telegram?.WebApp?.MainButton?.offClick,
      ),
    [],
  );

  // My listings filter & edit modal
  const [mineFilter, setMineFilter] = useState<MineFilter>('ALL');

  useEffect(() => {
    if (standalonePaymentMode) {
      setTab('payment');
      return;
    }
    const qTab = resolveTabFromQuery(searchParams.get('tab'));
    if (qTab) {
      setTab(qTab);
      if (qTab === 'mine' && highlightListingId) {
        setMineFilter('ALL');
      }
    }
  }, [standalonePaymentMode, searchParams, highlightListingId]);

  const openedHomeListingRef = useRef<number | null>(null);
  useEffect(() => {
    if (standalonePaymentMode || tab !== 'home' || !highlightListingId) return;
    if (openedHomeListingRef.current === highlightListingId) return;
    const match = listings.find((item) => item.id === highlightListingId);
    if (match) {
      openedHomeListingRef.current = highlightListingId;
      setSelectedListing(match);
    }
  }, [standalonePaymentMode, tab, highlightListingId, listings]);
  const [editingListing, setEditingListing] = useState<MarketplaceListing | null>(null);
  const [confirmListing, setConfirmListing] = useState<MarketplaceListing | null>(null);
  useEffect(() => {
    if (!confirmListing || !meData?.listings?.length) return;
    const fresh = meData.listings.find((l) => l.id === confirmListing.id);
    if (!fresh) return;
    const hasNewImages =
      (confirmListing.images?.length ?? 0) === 0 && (fresh.images?.length ?? 0) > 0;
    const statusChanged = fresh.status !== confirmListing.status;
    if (hasNewImages || statusChanged) {
      setConfirmListing(fresh);
    }
  }, [confirmListing, meData]);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);
  const [previewLightboxOpen, setPreviewLightboxOpen] = useState(false);
  const [confirmLightboxIdx, setConfirmLightboxIdx] = useState<number | null>(null);
  const readyToSubmitCount = useMemo(
    () => (meData?.listings || []).filter((l) => l.status === 'READY_TO_SUBMIT').length,
    [meData?.listings],
  );
  const [editDraft, setEditDraft] = useState({
    title: '',
    price: '',
    description: '',
    exchangeAllowed: false,
    exchangeOnly: false,
    googleLinked: false,
    gameCenterLinked: false,
  });
  const [listingActionBusyId, setListingActionBusyId] = useState<number | null>(null);

  // Prices tab interactive calculator
  const [calcInputPrice, setCalcInputPrice] = useState('250000');
  const [calcResultFee, setCalcResultFee] = useState<number | null>(null);

  // Dedicated payment experience state
  const [activeOrder, setActiveOrder] = useState<WebAppOrder | null>(null);
  const [paymentListing, setPaymentListing] = useState<PaymentListingSummary | null>(null);
  const [paymentServerNow, setPaymentServerNow] = useState<string | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const paymentLoadedKeyRef = useRef<string>('');
  const ensureFlightRef = useRef<Set<number>>(new Set());
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [topupAmount, setTopupAmount] = useState('25000');

  const getTelegramRawInitData = () => window.Telegram?.WebApp?.initData || '';

  const buildAuthHeaders = useCallback(
    (extra?: Record<string, string>): HeadersInit => {
      const headers: Record<string, string> = { ...(extra || {}) };
      if (sessionToken) {
        headers['X-WebApp-Session'] = sessionToken;
      } else {
        const raw = getTelegramRawInitData();
        if (raw) headers['X-Telegram-Init-Data'] = raw;
      }
      return headers;
    },
    [sessionToken],
  );
  useEffect(() => {
    buildAuthHeadersRef.current = buildAuthHeaders;
  }, [buildAuthHeaders]);

  // Initialize Telegram WebApp SDK (ready, expand, theme sync, safe-area insets)
  useEffect(() => {
    const wa = window.Telegram?.WebApp;
    if (!wa) return;
    wa.ready?.();
    wa.expand?.();

    const root = document.documentElement;
    const tp = wa.themeParams;
    if (tp) {
      if (tp.bg_color) root.style.setProperty('--tg-theme-bg-color', tp.bg_color);
      if (tp.text_color) root.style.setProperty('--tg-theme-text-color', tp.text_color);
      if (tp.button_color) root.style.setProperty('--tg-theme-button-color', tp.button_color);
      if (tp.button_text_color) root.style.setProperty('--tg-theme-button-text-color', tp.button_text_color);
    }

    const applyColorScheme = () => {
      if (wa.colorScheme === 'dark') root.classList.add('dark');
      else if (wa.colorScheme === 'light') root.classList.remove('dark');
    };

    const applySafeArea = () => {
      const top = Math.max(0, Number(wa.safeAreaInset?.top || 0), Number(wa.contentSafeAreaInset?.top || 0));
      const bottom = Math.max(0, Number(wa.safeAreaInset?.bottom || 0), Number(wa.contentSafeAreaInset?.bottom || 0));
      root.style.setProperty('--tg-safe-area-inset-top', `${top}px`);
      root.style.setProperty('--tg-safe-area-inset-bottom', `${bottom}px`);
    };

    applyColorScheme();
    applySafeArea();
    wa.onEvent?.('themeChanged', applyColorScheme);
    wa.onEvent?.('safeAreaChanged', applySafeArea);
    wa.onEvent?.('contentSafeAreaChanged', applySafeArea);
    return () => {
      wa.offEvent?.('themeChanged', applyColorScheme);
      wa.offEvent?.('safeAreaChanged', applySafeArea);
      wa.offEvent?.('contentSafeAreaChanged', applySafeArea);
    };
  }, []);

  // Telegram BackButton synchronization (strictly hidden in Standalone Payment Mode)
  useEffect(() => {
    const bb = window.Telegram?.WebApp?.BackButton;
    if (!bb?.show || !bb?.hide || !bb?.onClick || !bb?.offClick) return;
    if (standalonePaymentMode) {
      bb.hide();
      return;
    }
    const shouldShow = Boolean(selectedListing || editingListing || tab !== 'home');
    const handler = () => {
      if (editingListing) setEditingListing(null);
      else if (selectedListing) setSelectedListing(null);
      else if (tab === 'payment') {
        setTab(activeOrder?.paymentType === 'BALANCE_TOPUP' ? 'balance' : 'mine');
      } else setTab('home');
    };
    if (shouldShow) bb.show();
    else bb.hide();
    bb.onClick(handler);
    return () => {
      bb.offClick?.(handler);
    };
  }, [standalonePaymentMode, tab, selectedListing, editingListing, activeOrder?.paymentType]);

  // Telegram MainButton on "add" tab when authenticated (sole primary submit CTA inside Telegram)
  useEffect(() => {
    const mb = window.Telegram?.WebApp?.MainButton;
    if (!hasTelegramMainButton || !mb?.show || !mb?.hide || !mb?.setText || !mb?.onClick || !mb?.offClick) {
      return;
    }
    const isReady =
      !standalonePaymentMode &&
      tab === 'add' &&
      authStatus === 'authenticated' &&
      Boolean(meData?.authenticated) &&
      !selectedListing &&
      !editingListing &&
      !activeOrder;
    if (!isReady) {
      mb.hideProgress?.();
      mb.hide();
      return;
    }
    const isBalanceEnough =
      calculatedFee !== null && (meData?.balanceUzs ?? 0) >= calculatedFee;
    const label =
      calculatedFee !== null
        ? isBalanceEnough
          ? `Balansdan to‘lash (${formatUzs(calculatedFee)})`
          : `To‘lov qilish (${formatUzs(calculatedFee)})`
        : 'To‘lov qilish';
    mb.setText(label);
    mb.show();
    if (submitting) {
      mb.disable?.();
      mb.showProgress?.(true);
    } else {
      mb.enable?.();
      mb.hideProgress?.();
    }
    const handler = () => {
      if (submittingRef.current) return;
      void submitListingRef.current();
    };
    mb.onClick(handler);
    return () => {
      mb.offClick?.(handler);
    };
  }, [
    hasTelegramMainButton,
    standalonePaymentMode,
    tab,
    authStatus,
    meData?.authenticated,
    meData?.balanceUzs,
    calculatedFee,
    submitting,
    selectedListing,
    editingListing,
    activeOrder,
  ]);

  // Hide Telegram MainButton on unmount so it never leaks to other routes
  useEffect(() => {
    return () => {
      const mb = window.Telegram?.WebApp?.MainButton;
      mb?.hideProgress?.();
      mb?.hide?.();
    };
  }, []);

  // Fetch public tenants list
  useEffect(() => {
    fetch('/api/v1/webapp/tenants')
      .then((r) => r.json())
      .then((d: { tenants?: PublicTenant[] }) => {
        const list = d.tenants || [];
        setTenants(list);
        if (!slug && list[0]) {
          setActiveSlug(list[0].slug);
          navigate(`/webapp/${list[0].slug}`, { replace: true });
        }
      })
      .catch(() => {
        // Ignore transient network errors
      });
  }, [slug, navigate]);

  useEffect(() => {
    if (slug) {
      setActiveSlug(slug);
      setSessionToken('');
      setMeData(null);
      setBlockedState(null);
    }
  }, [slug]);

  // Authenticate automatically via Telegram initData (zero login/password/SMS!)
  useEffect(() => {
    if (!activeSlug) return;
    let cancelled = false;
    const rawInitData = getTelegramRawInitData();
    if (!rawInitData) {
      setAuthStatus('browser');
      setAuthError('');
      return;
    }

    setAuthStatus('checking');
    setAuthError('');
    fetch(`/api/v1/webapp/${activeSlug}/auth/telegram`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: rawInitData }),
    })
      .then(async (res) => {
        const body = (await res.json()) as {
          ok?: boolean;
          sessionToken?: string;
          error?: string;
          code?: string;
        };
        if (cancelled) return;
        if (res.status === 403 && (body.code === 'TENANT_BLOCKED' || body.code === 'BOT_BLOCKED')) {
          setBlockedState({
            code: body.code,
            message: body.error || 'Ushbu marketplace vaqtincha to‘xtatilgan.',
          });
          setAuthStatus('error');
          return;
        }
        if (!res.ok || !body.ok) {
          setAuthStatus('error');
          setAuthError(body.error || 'Telegram autentifikatsiyasi amalga oshmadi.');
          return;
        }
        setSessionToken(body.sessionToken || '');
        setAuthStatus('authenticated');
      })
      .catch(() => {
        if (!cancelled) {
          setAuthStatus('error');
          setAuthError('Server bilan aloqa o‘rnatib bo‘lmadi.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  const loadStore = useCallback(async () => {
    if (!activeSlug) return;
    const [bRes, mRes] = await Promise.all([
      fetch(`/api/v1/webapp/${activeSlug}/bootstrap`),
      fetch(`/api/v1/webapp/${activeSlug}/me`, {
        credentials: 'include',
        headers: buildAuthHeaders(),
      }),
    ]);

    if (bRes.status === 403) {
      const err = (await bRes.json().catch(() => ({}))) as { code?: string; error?: string };
      setBlockedState({
        code: err.code || 'TENANT_BLOCKED',
        message: err.error || 'Ushbu marketplace vaqtincha to‘xtatilgan yoki bloklangan.',
      });
      return;
    }

    if (bRes.ok) {
      setBlockedState(null);
      setBootstrap(await bRes.json());
    }
    if (mRes.ok) {
      const payload = await mRes.json();
      setMeData(payload);
      if (payload.authenticated && authStatus !== 'authenticated') {
        setAuthStatus('authenticated');
      }
    }
  }, [activeSlug, buildAuthHeaders, authStatus]);

  const loadListings = useCallback(
    async (opts?: { page?: number; append?: boolean }) => {
      if (!activeSlug || blockedState) return;
      const targetPage = opts?.page ?? 1;
      const append = Boolean(opts?.append && targetPage > 1);

      if (!append) {
        listingsAbortRef.current?.abort();
      }
      const controller = new AbortController();
      listingsAbortRef.current = controller;
      const seq = ++listingsSeqRef.current;

      setListingsLoading(true);
      if (!append) setListingsError(null);

      try {
        const qs = new URLSearchParams();
        if (filterType !== 'ALL') qs.set('type', filterType);
        if (search.trim()) qs.set('search', search.trim());
        if (onlyExchange) qs.set('exchange', 'true');
        qs.set('page', String(targetPage));
        qs.set('limit', '24');

        const res = await fetch(`/api/v1/webapp/${activeSlug}/listings?${qs.toString()}`, {
          signal: controller.signal,
        });
        if (seq !== listingsSeqRef.current) return;

        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
          if (!append) setListingsError(errPayload.error || 'E’lonlarni yuklab bo‘lmadi.');
          return;
        }
        const d = (await res.json()) as {
          listings: MarketplaceListing[];
          total?: number;
          page?: number;
          hasMore?: boolean;
        };
        const nextItems = Array.isArray(d.listings) ? d.listings : [];
        setListings((prev) => {
          if (!append) return nextItems;
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...nextItems.filter((x) => !seen.has(x.id))];
        });
        setListingsTotal(typeof d.total === 'number' ? d.total : nextItems.length);
        setListingsPage(typeof d.page === 'number' ? d.page : targetPage);
        setListingsHasMore(Boolean(d.hasMore));
        setListingsError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== listingsSeqRef.current) return;
        if (!append) setListingsError('Server bilan aloqa uzildi. Qayta urinib ko‘ring.');
      } finally {
        if (seq === listingsSeqRef.current) {
          setListingsLoading(false);
        }
      }
    },
    [activeSlug, filterType, search, onlyExchange, blockedState],
  );

  useEffect(() => {
    if (authStatus === 'checking') return;
    void loadStore();
  }, [loadStore, authStatus]);

  useEffect(() => {
    void loadListings({ page: 1, append: false });
    return () => {
      listingsAbortRef.current?.abort();
    };
  }, [loadListings]);

  // Server-authoritative fee calculation for Add form (never hardcoded)
  useEffect(() => {
    if (!activeSlug || blockedState) return;
    let cancelled = false;
    setFeeLoading(true);
    setFeeError(false);
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/webapp/${activeSlug}/calculate-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: form.exchangeOnly ? 0 : form.price }),
      })
        .then(async (r) => {
          if (!r.ok) throw new Error('FEE_FETCH_FAILED');
          return (await r.json()) as { feeUzs?: number };
        })
        .then((d) => {
          if (cancelled) return;
          if (typeof d.feeUzs === 'number') {
            setCalculatedFee(d.feeUzs);
            setFeeError(false);
          } else {
            setCalculatedFee(null);
            setFeeError(true);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCalculatedFee(null);
            setFeeError(true);
          }
        })
        .finally(() => {
          if (!cancelled) setFeeLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeSlug, form.price, form.exchangeOnly, blockedState]);

  // Server-authoritative fee calculation for Prices tab
  useEffect(() => {
    if (!activeSlug || tab !== 'prices' || blockedState) return;
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/webapp/${activeSlug}/calculate-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ price: calcInputPrice }),
      })
        .then((r) => r.json())
        .then((d: { feeUzs?: number }) => {
          if (typeof d.feeUzs === 'number') setCalcResultFee(d.feeUzs);
        })
        .catch(() => {});
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeSlug, tab, calcInputPrice, blockedState]);

  const filteredMyListings = useMemo(() => {
    const rows = meData?.listings || [];
    if (mineFilter === 'ALL') return rows;
    if (mineFilter === 'PENDING') {
      return rows.filter(
        (l) => l.status === 'READY_TO_SUBMIT' || l.status === 'PENDING_MODERATION' || l.status === 'DRAFT',
      );
    }
    if (mineFilter === 'ACTIVE') return rows.filter((l) => l.status === 'ACTIVE');
    if (mineFilter === 'WAITING_PAY') return rows.filter((l) => l.status === 'PENDING_PAYMENT');
    return rows.filter((l) => ['SOLD', 'EXCHANGED', 'REJECTED', 'DELETED'].includes(l.status));
  }, [meData?.listings, mineFilter]);

  const parsedFormPrice = useMemo(() => {
    const digits = form.price.replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  }, [form.price]);

  const openPaymentView = useCallback(
    (order: WebAppOrder, listingSummary: PaymentListingSummary | null = null, serverNow?: string | null) => {
      setActiveOrder(order);
      setPaymentListing(listingSummary);
      if (serverNow) setPaymentServerNow(serverNow);
      setPaymentError(null);
      setPaymentLoading(false);
      setTab('payment');
    },
    [],
  );

  const ensureListingPaymentOrder = useCallback(
    async (listingId: number) => {
      if (!activeSlug) return;
      if (ensureFlightRef.current.has(listingId)) return;
      ensureFlightRef.current.add(listingId);
      setPaymentLoading(true);
      setPaymentError(null);
      try {
        const res = await fetch(`/api/v1/webapp/${activeSlug}/payments/ensure-listing-order`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ listingId }),
        });
        const d = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          error?: string;
          message?: string;
          serverNow?: string;
        };
        if (d.order) {
          openPaymentView(d.order, d.listing ?? null, d.serverNow ?? null);
          void loadStore();
          return;
        }
        if (d.listing) setPaymentListing(d.listing);
        if (d.serverNow) setPaymentServerNow(d.serverNow);
        setPaymentError(
          sanitizeUserPaymentError(
            d.error || d.message,
            'To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
          ),
        );
      } catch {
        setPaymentError('To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.');
      } finally {
        ensureFlightRef.current.delete(listingId);
        setPaymentLoading(false);
      }
    },
    [activeSlug, buildAuthHeaders, loadStore, openPaymentView],
  );

  const submitListingCore = useCallback(async () => {
    if (submittingRef.current) return;
    if (!activeSlug) return;
    if (!meData?.authenticated) {
      push('Telegram autentifikatsiyasi yaroqsiz yoki eskirgan. WebApp ni bot ichidan qayta oching.', 'error');
      return;
    }
    const isBuy = form.type === 'BUY';
    const trimmedDesc = form.description.trim();
    const trimmedTitle = form.title.trim();
    if (!isBuy && trimmedTitle.length < 4) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Sarlavha kamida 4 ta belgidan iborat bo‘lsin.', 'error');
      return;
    }
    if (isBuy && parsedFormPrice <= 0) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Budjetni musbat son sifatida to‘g‘ri kiriting (masalan: 500.000).', 'error');
      return;
    }
    if (!isBuy && !form.exchangeOnly && parsedFormPrice <= 0) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Akkaunt narxini to‘g‘ri kiriting.', 'error');
      return;
    }
    if (isBuy && trimmedDesc.length < 3) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Qanday akkaunt kerakligini kamida 3 ta belgi bilan yozing.', 'error');
      return;
    }
    const rawStrength = form.teamStrength.trim();
    if (rawStrength) {
      const strengthNum = Number(rawStrength);
      if (!Number.isInteger(strengthNum) || strengthNum < 1000 || strengthNum > 4000) {
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
        setAddMode('edit');
        push('Jamoa kuchi 1000 dan 4000 gacha butun son bo‘lishi kerak.', 'error');
        return;
      }
    }
    if (!isBuy && selectedFiles.length === 0) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Kamida 1 ta haqiqiy rasm yuklang (1–8 ta).', 'error');
      return;
    }
    if (!isBuy && selectedFiles.length > 8) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push('Maksimal 8 ta rasm qabul qilinadi. Ortiqcha rasmlar qo‘shilmadi.', 'error');
      return;
    }
    if (!isBuy && localMedia.some((m) => m.previewStatus === 'loading')) {
      setAddMode('edit');
      push('Rasmlar tayyorlanmoqda. Iltimos, 1–2 soniya kutib qayta bosing.', 'info');
      return;
    }
    if (!isBuy && localMedia.some((m) => m.uploadStatus === 'uploading')) {
      setAddMode('edit');
      push('Rasmlar serverga yuklanmoqda. Tugashini kuting va qayta bosing.', 'info');
      return;
    }
    if (
      !isBuy &&
      localMedia.some(
        (m) =>
          !m.serverMediaId &&
          (!m.serverUploadSupported || !isServerAcceptedImageMime(detectMimeTypeFromFile(m.file))),
      )
    ) {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
      setAddMode('edit');
      push(
        'Ba’zi rasmlar server qabul qilmaydigan formatda (masalan, o‘girilmagan HEIC/AVIF). JPG, PNG, WebP yoki GIF tanlang.',
        'error',
      );
      return;
    }

    const effectiveTitle = isBuy
      ? trimmedTitle.length >= 4
        ? trimmedTitle
        : `Akkaunt sotib olish`
      : trimmedTitle;

    const chosenPaymentMethod: 'BALANCE' | 'HAMYON' =
      calculatedFee !== null && (meData?.balanceUzs ?? 0) >= calculatedFee
        ? 'BALANCE'
        : 'HAMYON';

    const preUploadedMediaIds = !isBuy
      ? localMedia.map((m) => m.serverMediaId).filter((id): id is string => Boolean(id))
      : [];
    const allPreUploaded = !isBuy && localMedia.length > 0 && preUploadedMediaIds.length === localMedia.length;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      let res: Response;
      if (isBuy) {
        res = await fetch(`/api/v1/webapp/${activeSlug}/listings`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            type: 'BUY',
            title: effectiveTitle,
            price: form.price,
            exchangeAllowed: form.exchangeAllowed,
            exchangeOnly: false,
            googleLinked: form.googleLinked,
            gameCenterLinked: form.gameCenterLinked,
            teamStrength: rawStrength ? Number(rawStrength) : null,
            description: trimmedDesc,
            paymentMethod: chosenPaymentMethod,
          }),
        });
      } else if (allPreUploaded) {
        res = await fetch(`/api/v1/webapp/${activeSlug}/listings`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            type: form.type,
            title: effectiveTitle,
            price: form.exchangeOnly ? '0' : form.price,
            exchangeAllowed: form.exchangeAllowed,
            exchangeOnly: form.exchangeOnly,
            googleLinked: form.googleLinked,
            gameCenterLinked: form.gameCenterLinked,
            teamStrength: rawStrength ? Number(rawStrength) : undefined,
            description: form.description,
            mediaIds: preUploadedMediaIds,
            paymentMethod: chosenPaymentMethod,
          }),
        });
      } else {
        const formData = new FormData();
        formData.append('type', form.type);
        formData.append('title', effectiveTitle);
        formData.append('price', form.exchangeOnly ? '0' : form.price);
        formData.append('exchangeAllowed', String(form.exchangeAllowed));
        formData.append('exchangeOnly', String(form.exchangeOnly));
        formData.append('googleLinked', String(form.googleLinked));
        formData.append('gameCenterLinked', String(form.gameCenterLinked));
        if (rawStrength) {
          formData.append('teamStrength', rawStrength);
        }
        formData.append('description', form.description);
        formData.append('paymentMethod', chosenPaymentMethod);
        for (const item of localMedia) {
          formData.append('images', item.file);
        }

        res = await fetch(`/api/v1/webapp/${activeSlug}/listings`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(),
          body: formData,
        });
      }
      const d = (await res.json().catch(() => ({}))) as {
        error?: string;
        duplicate?: boolean;
        readyToSubmit?: boolean;
        listing?: MarketplaceListing | null;
        paymentOrder?: WebAppOrder | null;
      };
      if (!res.ok) {
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('error');
        const fallbackMsg =
          res.status === 413
            ? 'Fayl hajmi 5 MB dan katta.'
            : res.status === 415
              ? 'Faqat JPG, PNG, WebP yoki GIF formatdagi rasmlar qabul qilinadi.'
              : res.status === 503
                ? 'Media saqlash kanali sozlanmagan yoki bot kanalda admin emas.'
                : res.status === 400
                  ? 'Yuborilgan ma’lumot yoki fayl noto‘g‘ri.'
                  : 'E’lon yuborilmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.';
        push(
          sanitizeUserPaymentError(d.error, fallbackMsg),
          'error',
        );
        return;
      }
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('success');
      setSelectedFiles([]);
      setForm((prev) => ({ ...prev, title: '', price: '', description: '' }));
      setAddMode('edit');
      if (d.readyToSubmit && d.listing) {
        setConfirmListing({
          ...d.listing,
          images: Array.isArray(d.listing.images) ? d.listing.images : [],
        });
        setTab('mine');
        push('To‘lov balansdan yechildi. Endi ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.', 'success');
      } else if (d.paymentOrder) {
        openPaymentView(d.paymentOrder, null, null);
        push(
          d.duplicate
            ? 'Mavjud to‘lov buyurtmasi ochildi.'
            : 'To‘lov buyurtmasi yaratildi.',
          'info',
        );
      } else if (d.listing?.id) {
        setTab('payment');
        void ensureListingPaymentOrder(d.listing.id);
      } else if (d.duplicate) {
        push('E’loningiz allaqachon qabul qilingan.', 'info');
        setTab('mine');
      } else {
        push('E’lon yuborildi.', 'success');
        setTab('mine');
      }
      void loadStore();
    } catch {
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('error');
      push('Server bilan aloqa uzildi. Internetni tekshirib qayta urinib ko‘ring.', 'error');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [
    activeSlug,
    buildAuthHeaders,
    calculatedFee,
    form,
    loadStore,
    meData,
    parsedFormPrice,
    push,
    selectedFiles,
    localMedia,
    openPaymentView,
    ensureListingPaymentOrder,
  ]);

  useEffect(() => {
    submitListingRef.current = submitListingCore;
  }, [submitListingCore]);

  const handleSubmitListing = (e: FormEvent) => {
    e.preventDefault();
    void submitListingCore();
  };

  const openEditListing = (item: MarketplaceListing) => {
    const normalizedExchange = normalizeExchangeState(
      { exchangeAllowed: item.exchangeAllowed, exchangeOnly: item.exchangeOnly },
      item.type,
    );
    setEditingListing(item);
    setEditDraft({
      title: item.title,
      price: item.type !== 'BUY' && normalizedExchange.exchangeOnly ? '' : String(item.priceUzs),
      description: item.description || '',
      exchangeAllowed: normalizedExchange.exchangeAllowed,
      exchangeOnly: normalizedExchange.exchangeOnly,
      googleLinked: item.googleLinked,
      gameCenterLinked: item.gameCenterLinked,
    });
  };

  const handleSaveEditListing = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSlug || !editingListing) return;
    const isBuyEdit = editingListing.type === 'BUY';
    const normalizedExchange = normalizeExchangeState(
      { exchangeAllowed: editDraft.exchangeAllowed, exchangeOnly: editDraft.exchangeOnly },
      editingListing.type,
    );
    setListingActionBusyId(editingListing.id);
    try {
      const res = await fetch(`/api/v1/webapp/${activeSlug}/listings/${editingListing.id}`, {
        method: 'PUT',
        credentials: 'include',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: editDraft.title,
          price: !isBuyEdit && normalizedExchange.exchangeOnly ? 0 : editDraft.price,
          description: editDraft.description,
          exchangeAllowed: normalizedExchange.exchangeAllowed,
          exchangeOnly: normalizedExchange.exchangeOnly,
          googleLinked: editDraft.googleLinked,
          gameCenterLinked: editDraft.gameCenterLinked,
        }),
      });
      const d = (await res.json()) as { error?: string; listing?: MarketplaceListing };
      if (!res.ok) {
        push(d.error || 'E’lonni tahrirlab bo‘lmadi', 'error');
        return;
      }
      if (d.listing && confirmListing?.id === d.listing.id) {
        setConfirmListing(d.listing);
      }
      push('E’lon yangilandi', 'success');
      setEditingListing(null);
      void loadStore();
      void loadListings({ page: 1, append: false });
    } finally {
      setListingActionBusyId(null);
    }
  };

  const handleCancelListing = async (item: MarketplaceListing) => {
    if (!activeSlug) return;
    setListingActionBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/webapp/${activeSlug}/listings/${item.id}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        push(d.error || 'E’lonni bekor qilib bo‘lmadi', 'error');
        return;
      }
      push(`E’lon (${item.listingCode}) bekor qilindi`, 'success');
      void loadStore();
      void loadListings();
    } finally {
      setListingActionBusyId(null);
    }
  };

  const handleMarkListingSold = async (item: MarketplaceListing) => {
    if (!activeSlug) return;
    setListingActionBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/webapp/${activeSlug}/listings/${item.id}/sold`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        push(d.error || 'Holatni yangilab bo‘lmadi', 'error');
        return;
      }
      push(
        item.type === 'BUY'
          ? `E’lon (${item.listingCode}) yakunlangan deb belgilandi`
          : `E’lon (${item.listingCode}) sotilgan deb belgilandi`,
        'success',
      );
      void loadStore();
      void loadListings();
    } finally {
      setListingActionBusyId(null);
    }
  };

  const handlePayListingFromBalance = async (item: MarketplaceListing) => {
    if (!activeSlug) return;
    setListingActionBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/webapp/${activeSlug}/listings/${item.id}/pay-balance`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        listing?: MarketplaceListing;
      };
      if (!res.ok) {
        push(d.error || 'Balansdan to‘lab bo‘lmadi.', 'error');
        return;
      }
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('success');
      if (d.listing) {
        setConfirmListing({
          ...item,
          ...d.listing,
          images: Array.isArray(item.images) ? item.images : [],
        });
      }
      push('To‘lov balansdan yechildi! Moderatsiyaga yuborish uchun «Tasdiqlash» tugmasini bosing.', 'success');
      void loadStore();
    } finally {
      setListingActionBusyId(null);
    }
  };

  const handleConfirmSubmitListing = async (listingId: number) => {
    if (!activeSlug) return;
    setConfirmSubmitting(true);
    setListingActionBusyId(listingId);
    try {
      const res = await fetch(`/api/v1/webapp/${activeSlug}/listings/${listingId}/submit`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        listing?: { status?: string };
      };
      if (!res.ok) {
        push(d.error || 'E’lonni moderatsiyaga yuborib bo‘lmadi.', 'error');
        return;
      }
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('success');
      setConfirmListing(null);
      setPaymentListing((prev) =>
        prev && prev.id === listingId ? { ...prev, status: 'PENDING_MODERATION' } : prev,
      );
      push('E’loningiz moderatsiyaga yuborildi!', 'success');
      void loadStore();
      void loadListings();
    } finally {
      setConfirmSubmitting(false);
      setListingActionBusyId(null);
    }
  };

  const loadPaymentOrderById = useCallback(
    async (orderId: number, fallbackListingId: number | null) => {
      if (!activeSlug) return;
      setPaymentLoading(true);
      setPaymentError(null);
      try {
        const res = await fetch(`/api/v1/webapp/${activeSlug}/payments/${orderId}`, {
          credentials: 'include',
          headers: buildAuthHeaders(),
        });
        const d = (await res.json().catch(() => ({}))) as {
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          error?: string;
          serverNow?: string;
        };
        if (res.ok && d.order) {
          openPaymentView(d.order, d.listing ?? null, d.serverNow ?? null);
          return;
        }
        if (res.status === 404 && fallbackListingId) {
          await ensureListingPaymentOrder(fallbackListingId);
          return;
        }
        setPaymentError(
          sanitizeUserPaymentError(
            d.error,
            'To‘lov buyurtmasi topilmadi yoki sizga tegishli emas.',
          ),
        );
      } catch {
        setPaymentError('Server bilan bog‘lanishda xatolik. Qayta urinib ko‘ring.');
      } finally {
        setPaymentLoading(false);
      }
    },
    [activeSlug, buildAuthHeaders, ensureListingPaymentOrder, openPaymentView],
  );

  // Auto-resolve payment order on direct bot entry (?tab=payment&orderId=...&listingId=...)
  useEffect(() => {
    if (tab !== 'payment' || !activeSlug || authStatus !== 'authenticated') return;
    if (!queryOrderId && !highlightListingId) {
      if (!activeOrder && !paymentLoading) {
        setPaymentError('To‘lov buyurtmasi topilmadi.');
      }
      return;
    }
    const key = `${activeSlug}:${queryOrderId ?? ''}:${highlightListingId ?? ''}`;
    if (paymentLoadedKeyRef.current === key) return;
    paymentLoadedKeyRef.current = key;
    if (queryOrderId) {
      void loadPaymentOrderById(queryOrderId, highlightListingId);
    } else if (highlightListingId) {
      void ensureListingPaymentOrder(highlightListingId);
    }
  }, [
    tab,
    activeSlug,
    authStatus,
    queryOrderId,
    highlightListingId,
    activeOrder,
    paymentLoading,
    loadPaymentOrderById,
    ensureListingPaymentOrder,
  ]);

  const handleCheckPaymentDetailed = useCallback(
    async (orderId: number, options?: { silent?: boolean }) => {
      if (!activeSlug) return null;
      setPaymentBusy(true);
      try {
        const res = await fetch(`/api/v1/webapp/${activeSlug}/payments/${orderId}/check`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(),
        });
        const d = (await res.json().catch(() => ({}))) as {
          message?: string;
          verified?: boolean;
          error?: string;
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          serverNow?: string;
        };
        if (!options?.silent && d.message) {
          push(d.message, d.verified ? 'success' : 'info');
        }
        if (d.order && (d.verified || d.order.status === 'CANCELLED' || d.order.status === 'EXPIRED')) {
          void loadStore();
        }
        return d;
      } catch {
        return null;
      } finally {
        setPaymentBusy(false);
      }
    },
    [activeSlug, buildAuthHeaders, loadStore, push],
  );

  const handlePollPaymentStatus = useCallback(
    async (orderId: number) => {
      if (!activeSlug) return null;
      try {
        const res = await fetch(`/api/v1/webapp/${activeSlug}/payments/${orderId}`, {
          credentials: 'include',
          headers: buildAuthHeaders(),
        });
        if (!res.ok) return null;
        const d = (await res.json().catch(() => ({}))) as {
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          serverNow?: string;
        };
        if (d.order?.status === 'PAID') {
          void loadStore();
        }
        return d;
      } catch {
        return null;
      }
    },
    [activeSlug, buildAuthHeaders, loadStore],
  );

  const handleCancelPaymentDetailed = useCallback(
    async (orderId: number) => {
      if (!activeSlug) return null;
      setPaymentBusy(true);
      try {
        const res = await fetch(`/api/v1/webapp/${activeSlug}/payments/${orderId}/cancel`, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(),
        });
        const d = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          status?: string;
          message?: string;
          error?: string;
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          serverNow?: string;
        };
        void loadStore();
        return d;
      } catch {
        return null;
      } finally {
        setPaymentBusy(false);
      }
    },
    [activeSlug, buildAuthHeaders, loadStore],
  );

  const handleCancelPayment = useCallback(
    async (orderId: number) => {
      const d = await handleCancelPaymentDetailed(orderId);
      if (!d) {
        push('Bekor qilish so‘rovini yuborib bo‘lmadi.', 'error');
        return;
      }
      if (d.order && activeOrder?.id === d.order.id) {
        setActiveOrder(d.order);
        if (d.listing !== undefined) setPaymentListing(d.listing);
        if (d.serverNow) setPaymentServerNow(d.serverNow);
      }
      push(d.message || d.error || 'So‘rov yuborildi', d.ok ? 'success' : 'info');
    },
    [activeOrder?.id, handleCancelPaymentDetailed, push],
  );

  const handleCreateTopup = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSlug) return;
    if (!meData?.authenticated) {
      push('Balans to‘ldirish uchun ilovani Telegram botidan oching.', 'error');
      return;
    }
    const res = await fetch(`/api/v1/webapp/${activeSlug}/topup`, {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ amount: topupAmount }),
    });
    const d = (await res.json()) as { error?: string; order?: WebAppOrder };
    if (res.ok && d.order) {
      openPaymentView(d.order, null, null);
      void loadStore();
    } else {
      push(
        sanitizeUserPaymentError(
          d.error,
          'To‘lovni yaratib bo‘lmadi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
        ),
        'error',
      );
    }
  };

  const botLink = bootstrap?.bot?.botUsername ? `https://t.me/${bootstrap.bot.botUsername}` : '';
  const isPrivateTab = tab === 'add' || tab === 'mine' || tab === 'balance' || tab === 'payment';
  const showBrowserNotice = authStatus !== 'authenticated' && authStatus !== 'checking';

  const renderTelegramRequiredCard = () => (
    <div className="max-w-lg mx-auto rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-slate-900 p-6 text-center space-y-4">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400">
        <Send className="h-5 w-5" />
      </div>
      <div className="space-y-1.5">
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
          Telegram autentifikatsiyasi talab qilinadi
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {authError ||
            'Shaxsiy bo‘limlar (e’lon berish, e’lonlarim va balans) faqat Telegram ichidan tekshirilgan initData orqali ishlaydi. WebApp ni Telegram botdan qayta oching yoki barcha amallarni to‘g‘ridan-to‘g‘ri bot chatida bajaring.'}
        </p>
      </div>
      {botLink && (
        <a
          href={botLink}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
        >
          <ExternalLink className="h-4 w-4" /> @{bootstrap?.bot?.botUsername} botini ochish
        </a>
      )}
    </div>
  );

  // Blocked tenant or bot state
  if (blockedState) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="font-display text-xl font-bold">Marketplace faol emas</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{blockedState.message}</p>
          <p className="font-mono text-xs text-slate-400">{blockedState.code}</p>
        </div>
      </div>
    );
  }

  const renderListingPreviewCard = () => (
    <LiveListingPreviewCard
      type={form.type}
      title={form.title}
      parsedPrice={parsedFormPrice}
      teamStrength={form.teamStrength}
      description={form.description}
      googleLinked={form.googleLinked}
      gameCenterLinked={form.gameCenterLinked}
      exchangeAllowed={form.exchangeAllowed}
      exchangeOnly={form.exchangeOnly}
      previewUrl={previewUrl || null}
      mediaCount={selectedFiles.length}
      username={meData?.user?.username}
      onOpenPreviewMedia={previewUrl ? () => setPreviewLightboxOpen(true) : undefined}
    />
  );

  return (
    <div
      className={`min-h-screen overflow-x-clip bg-[#F7F8FA] dark:bg-[#05080F] text-[#0F172A] dark:text-[#F8FAFC] transition-colors duration-200 ${
        standalonePaymentMode
          ? 'pb-[max(1.5rem,env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))] pt-[max(env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))]'
          : 'pb-[calc(5.75rem+max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px)))] md:pb-12'
      }`}
    >
      {/* Stitch v3 Sticky Glass Header (hidden in Standalone Payment Mode) */}
      {!standalonePaymentMode && (
        <header
          className="sticky top-0 z-30 wa-glass border-b pt-[max(env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))]"
          style={{ borderColor: 'var(--wa-border)' }}
        >
          <div className="max-w-7xl mx-auto px-4 h-[60px] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setTab('home')}
              className="flex items-center gap-2.5 min-w-0 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 rounded-xl"
            >
              <span className="wa-brand-pill flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm transition-transform group-active:scale-95">
                <Gamepad2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex flex-col">
                <span className="font-display text-[15px] font-bold leading-tight truncate text-slate-900 dark:text-[#F8FAFC]">
                  {bootstrap?.settings?.marketplaceTitle || 'eFootball Bozor'}
                </span>
                <span className="font-mono text-[11px] leading-tight truncate text-slate-500 dark:text-slate-400">
                  {bootstrap?.bot?.botUsername ? `@${bootstrap.bot.botUsername}` : 'Rasmiy market'}
                </span>
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-[#94A3B8]">
              {(
                [
                  ['home', 'Bozor'],
                  ['add', 'E’lon berish'],
                  ['mine', 'E’lonlarim'],
                  ['balance', 'Balans'],
                  ['admins', 'Adminlar'],
                  ['prices', 'Narxlar'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                    tab === k
                      ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                  {tab === k && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[18px] h-0.5 rounded-full bg-emerald-500"
                    />
                  )}
                </button>
              ))}
            </nav>

            <div className="flex items-center gap-1.5 shrink-0">
              {meData?.authenticated && (
                <button
                  type="button"
                  onClick={() => setTab('balance')}
                  className="wa-brand-soft inline-flex h-9 items-center gap-1.5 rounded-full border border-emerald-500/20 px-2.5 sm:px-3 font-mono text-[12px] font-semibold tabular-nums whitespace-nowrap transition-transform active:scale-95"
                  title="Balans"
                >
                  <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{formatUzs(meData.balanceUzs)}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setTab('prices')}
                aria-label="Narxlar va kalkulyator"
                title="Narxlar va kalkulyator"
                className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                  tab === 'prices'
                    ? 'wa-brand-soft border-emerald-500/40'
                    : 'bg-white dark:bg-[#121B2E] border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-emerald-500/40'
                }`}
              >
                <Calculator className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
              {tenants.length > 1 && !window.Telegram?.WebApp?.initData && (
                <select
                  value={activeSlug}
                  onChange={(e) => navigate(`/webapp/${e.target.value}`)}
                  className="wa-input h-9 px-2.5 text-xs max-w-[130px]"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.slug} className="dark:bg-[#0F172A]">
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={toggleTheme}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 dark:border-white/10 bg-white dark:bg-[#121B2E] text-slate-600 dark:text-slate-300 transition-colors hover:border-emerald-500/40 hover:text-slate-900 dark:hover:text-white"
                aria-label="Mavzuni almashtirish"
              >
                {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
              </button>
            </div>
          </div>
        </header>
      )}

      <main className={standalonePaymentMode ? 'w-full' : 'max-w-7xl mx-auto px-4 py-5 space-y-5'}>
        {/* Safe Browser Notice (no login form, no personal data leak) */}
        {!standalonePaymentMode && showBrowserNotice && tab === 'home' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            <span>
              Siz ommaviy katalog ko‘rish rejimidasiz. E’lon berish va balansni boshqarishni Telegram bot chatida yoki tekshirilgan WebApp sessiyasida bajarishingiz mumkin.
            </span>
            {botLink && (
              <a
                href={botLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline hover:no-underline shrink-0"
              >
                Botga o‘tish <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}

        {/* TAB 1: HOME / CATALOG — Stitch v3 Sports-Fintech Bozor */}
        {tab === 'home' && (
          <div className="space-y-4 wa-page-enter">
            {/* Compact Sports-Fintech Hero Banner (Light/Dark WebP via CSS :root/.dark) */}
            <div className="wa-hero-banner relative overflow-hidden rounded-2xl min-h-[112px] sm:min-h-[156px]">
              {bootstrap?.settings?.bannerUrl && (
                <ImageWithFallback
                  src={bootstrap.settings.bannerUrl}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
              <div className="wa-hero-banner-overlay relative inset-0 flex items-center justify-between gap-3 p-4 sm:p-6 min-h-[112px] sm:min-h-[156px]">
                <div className="space-y-1 max-w-xl min-w-0">
                  <p className="wa-hero-banner-handle inline-flex items-center gap-1.5 text-[11px] font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Rasmiy garant nazorati</span>
                  </p>
                  <h1 className="wa-hero-banner-title font-display text-[18px] sm:text-2xl font-extrabold leading-snug tracking-tight">
                    {bootstrap?.settings?.marketplaceTitle || 'Xavfsiz akkaunt savdosi va obmen'}
                  </h1>
                  {bootstrap?.settings?.botDescription && (
                    <p className="wa-hero-banner-subtext hidden sm:block text-sm line-clamp-2">
                      {bootstrap.settings.botDescription}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab('add')}
                    className="wa-btn wa-brand-pill inline-flex items-center gap-1.5 px-3.5 sm:px-5 text-[13px] font-bold shadow-sm hover:opacity-95 whitespace-nowrap shrink-0"
                  >
                    <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>E’lon</span>
                  </button>
                  <div className="hidden sm:flex">
                    <WebAppHelpButton
                      title={WEBAPP_HELP_COPY.heroCta.title}
                      description={WEBAPP_HELP_COPY.heroCta.description}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Search + Category Filter Chips */}
            <div className="space-y-3">
              <div className="flex flex-col lg:flex-row gap-3 lg:items-center">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <MarketplaceSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="O‘yinchi, OVR yoki kod..."
                  />
                  <WebAppHelpButton
                    title={WEBAPP_HELP_COPY.marketHeader.title}
                    description={WEBAPP_HELP_COPY.marketHeader.description}
                  />
                </div>
                <MarketplaceCategoryFilter
                  filterType={filterType}
                  onlyExchange={onlyExchange}
                  onSelectFilterType={setFilterType}
                  onToggleExchange={() => setOnlyExchange((p) => !p)}
                />
              </div>

              {/* Feed Header + Real Refresh */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-600 dark:text-slate-300">
                  Faol e’lonlar{' '}
                  <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    ({listingsLoading && listings.length === 0 ? '…' : listingsTotal})
                  </span>
                </span>
                <button
                  type="button"
                  disabled={listingsLoading}
                  onClick={() => void loadListings({ page: 1, append: false })}
                  className="wa-brand-soft inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${listingsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Yangilash</span>
                </button>
              </div>
            </div>

            {listingsError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/25 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
                <span>{listingsError}</span>
                <button
                  type="button"
                  onClick={() => void loadListings({ page: 1, append: false })}
                  className="font-semibold underline hover:no-underline"
                >
                  Qayta yuklash
                </button>
              </div>
            )}

            {listingsLoading && listings.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                <MarketplaceCardSkeleton />
                <MarketplaceCardSkeleton />
                <MarketplaceCardSkeleton />
              </div>
            ) : listings.length === 0 ? (
              <div className="wa-card p-6 sm:p-10">
                <EmptyState
                  title="E’lonlar topilmadi"
                  description={
                    onlyExchange || filterType !== 'ALL' || search.trim()
                      ? 'Tanlangan filtr bo‘yicha faol e’lonlar topilmadi.'
                      : 'Qidiruv so‘zini o‘zgartiring yoki birinchi bo‘lib yangi e’lon joylang.'
                  }
                  action={
                    onlyExchange || filterType !== 'ALL' || search.trim() ? (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterType('ALL');
                          setOnlyExchange(false);
                          setSearch('');
                        }}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-2xl border border-slate-300 dark:border-slate-700 px-5 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        Filtrlarni tozalash
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab('add')}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
                      >
                        <PlusCircle className="h-4 w-4" aria-hidden="true" />
                        E’lon berish
                      </button>
                    )
                  }
                />
              </div>
            ) : (
              <div className="space-y-4">
                <div
                  className={`wa-stagger grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5 transition-opacity ${
                    listingsLoading ? 'opacity-65' : 'opacity-100'
                  }`}
                >
                  {listings.map((item) => (
                    <MarketplaceListingCard
                      key={item.id}
                      item={item}
                      onClick={(clicked) => {
                        const full = listings.find((l) => l.id === clicked.id) || item;
                        setSelectedListing(full);
                      }}
                    />
                  ))}
                </div>
                {listingsHasMore && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      disabled={listingsLoading}
                      onClick={() => void loadListings({ page: listingsPage + 1, append: true })}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-2xl border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0F172A] px-6 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-emerald-500/50 transition-colors disabled:opacity-60"
                    >
                      {listingsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Yana yuklash
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Loading Auth State for Private Tabs */}
        {isPrivateTab && authStatus === 'checking' && (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <p className="text-xs">Telegram orqali xavfsiz tekshirilmoqda...</p>
          </div>
        )}

        {/* Require Verified Telegram Session for Private Tabs */}
        {isPrivateTab && authStatus !== 'checking' && !meData?.authenticated && renderTelegramRequiredCard()}

        {/* TAB 2: ADD LISTING — Stitch v3 Stepper & Editor */}
        {tab === 'add' && meData?.authenticated && (
          <div className="max-w-5xl mx-auto space-y-4 wa-page-enter">
            {/* Compact Title */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
                  Yangi e’lon
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-[#94A3B8]">
                  To‘lov server tarifidan avtomatik hisoblanadi.
                </p>
              </div>
            </div>

            {/* Stitch v3 Stepper Progress Card */}
            {(() => {
              const step2Ready =
                form.type === 'BUY'
                  ? form.description.trim().length > 0 && parsedFormPrice > 0
                  : form.title.trim().length > 0 && (form.exchangeOnly || parsedFormPrice > 0);
              const progressPct = addMode === 'preview' ? 100 : step2Ready ? 72 : 36;
              return (
                <div className="wa-card p-3.5 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setAddMode('edit')}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold text-center transition-colors ${
                        addMode === 'edit' && !step2Ready
                          ? 'wa-brand-pill shadow-sm'
                          : 'wa-brand-soft'
                      }`}
                    >
                      1. Tur
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddMode('edit')}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold text-center transition-colors ${
                        addMode === 'edit' && step2Ready
                          ? 'wa-brand-pill shadow-sm'
                          : step2Ready
                            ? 'wa-brand-soft'
                            : 'wa-subtle-surface text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      2. Ma’lumot
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddMode('preview')}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold text-center transition-colors inline-flex items-center justify-center gap-1 ${
                        addMode === 'preview'
                          ? 'wa-brand-pill shadow-sm'
                          : 'wa-subtle-surface text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      3. Ko‘rinish
                    </button>
                  </div>
                  <div className="wa-subtle-surface w-full h-1.5 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Modular Form Cards */}
              <form
                ref={formRef}
                onSubmit={handleSubmitListing}
                className={`lg:col-span-7 space-y-4 min-w-0 ${addMode === 'preview' ? 'hidden lg:block' : 'block'}`}
              >
                {/* 1. Interactive Listing Type Selector Cards */}
                <section className="wa-card p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      1. E’lon turi
                    </h3>
                    <span className="text-[11px] text-slate-400 dark:text-[#64748B]">
                      {form.type === 'SELL' ? 'Sotuvchi' : 'Xaridor'}
                    </span>
                  </div>
                  <ListingTypeSelector
                    value={form.type}
                    onChange={(t) =>
                      setForm((prev) => {
                        const normalized = normalizeExchangeState(
                          { exchangeAllowed: prev.exchangeAllowed, exchangeOnly: prev.exchangeOnly },
                          t,
                        );
                        return {
                          ...prev,
                          type: t,
                          exchangeAllowed: normalized.exchangeAllowed,
                          exchangeOnly: normalized.exchangeOnly,
                        };
                      })
                    }
                  />
                </section>

                {/* 2. Core Details */}
                <section className="wa-card p-4 sm:p-5 space-y-4">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {form.type === 'BUY' ? '2. Xarid talablari' : '2. Asosiy ma’lumotlar'}
                  </h3>

                  {form.type === 'SELL' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="wa-listing-title" className="text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                          Sarlavha
                        </label>
                        <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-[#64748B]">
                          {form.title.length}/120
                        </span>
                      </div>
                      <input
                        id="wa-listing-title"
                        required
                        maxLength={120}
                        value={form.title}
                        onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                        placeholder="Masalan: Epic Gullit + Messi 3180"
                        className="wa-input h-12 w-full px-3.5 text-sm"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <label htmlFor="wa-listing-price" className="text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                        {form.type === 'BUY' ? 'Budjet' : 'Narx'}
                      </label>
                      <div className="relative">
                        <input
                          id="wa-listing-price"
                          type="text"
                          inputMode="numeric"
                          disabled={form.type === 'SELL' && form.exchangeOnly}
                          required={form.type === 'BUY' || !form.exchangeOnly}
                          value={form.type === 'SELL' && form.exchangeOnly ? '' : form.price}
                          onChange={(e) => {
                            const cleaned = e.target.value.replace(/[^\d.,\s]/g, '');
                            setForm((prev) => ({ ...prev, price: cleaned }));
                          }}
                          placeholder={
                            form.type === 'BUY'
                              ? '500.000'
                              : form.exchangeOnly
                                ? 'Obmen'
                                : '299000'
                          }
                          className="wa-input h-12 w-full pl-3.5 pr-16 text-sm font-mono tabular-nums disabled:opacity-50"
                        />
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md bg-slate-200/75 dark:bg-[#172338] px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-[#94A3B8]">
                          so‘m
                        </span>
                      </div>
                      {(form.type === 'BUY' || !form.exchangeOnly) && parsedFormPrice > 0 && (
                        <p className="font-mono text-[11px] tabular-nums text-emerald-600 dark:text-[#10B981] truncate">
                          {formatUzs(parsedFormPrice)}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      <label htmlFor="wa-listing-ovr" className="text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
                        {form.type === 'BUY' ? 'Min OVR (ixtiyoriy)' : 'Jamoa kuchi'}
                      </label>
                      <div className="relative">
                        <input
                          id="wa-listing-ovr"
                          type="number"
                          inputMode="numeric"
                          min={1000}
                          max={4000}
                          value={form.teamStrength}
                          onChange={(e) => setForm((prev) => ({ ...prev, teamStrength: e.target.value }))}
                          placeholder={form.type === 'BUY' ? '3100' : '3120'}
                          className="wa-input h-12 w-full pl-3.5 pr-14 text-sm font-mono tabular-nums"
                        />
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md bg-slate-200/75 dark:bg-[#172338] px-2 py-0.5 text-[10px] font-bold tracking-wide text-slate-600 dark:text-[#94A3B8]">
                          OVR
                        </span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. Account Features Toggle Chips */}
                <section className="wa-card p-4 sm:p-5 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {form.type === 'BUY' ? '3. Qo‘shimcha talablar (ixtiyoriy)' : '3. Akkaunt xususiyatlari'}
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      form.type === 'BUY'
                        ? ([
                            {
                              key: 'googleLinked',
                              label: form.googleLinked ? 'Google kerak' : 'Google (farqi yo‘q)',
                              active: form.googleLinked,
                              Icon: ShieldCheck,
                              onToggle: () => setForm((prev) => ({ ...prev, googleLinked: !prev.googleLinked })),
                            },
                            {
                              key: 'gameCenterLinked',
                              label: form.gameCenterLinked ? 'GC kerak' : 'GC (farqi yo‘q)',
                              active: form.gameCenterLinked,
                              Icon: Gamepad2,
                              onToggle: () => setForm((prev) => ({ ...prev, gameCenterLinked: !prev.gameCenterLinked })),
                            },
                            {
                              key: 'exchangeAllowed',
                              label: form.exchangeAllowed ? 'Obmen qabul qilinadi' : 'Faqat sotib olish',
                              active: form.exchangeAllowed,
                              Icon: Repeat,
                              onToggle: () =>
                                setForm((prev) => {
                                  const next = toggleExchangeAllowed(
                                    { exchangeAllowed: prev.exchangeAllowed, exchangeOnly: prev.exchangeOnly },
                                    'BUY',
                                  );
                                  return { ...prev, ...next };
                                }),
                            },
                          ] as const)
                        : ([
                            {
                              key: 'googleLinked',
                              label: form.googleLinked ? 'Google ulangan' : 'Google',
                              active: form.googleLinked,
                              Icon: ShieldCheck,
                              onToggle: () => setForm((prev) => ({ ...prev, googleLinked: !prev.googleLinked })),
                            },
                            {
                              key: 'gameCenterLinked',
                              label: 'Game Center',
                              active: form.gameCenterLinked,
                              Icon: Gamepad2,
                              onToggle: () => setForm((prev) => ({ ...prev, gameCenterLinked: !prev.gameCenterLinked })),
                            },
                            {
                              key: 'exchangeAllowed',
                              label: 'Obmen mumkin',
                              active: form.exchangeAllowed,
                              Icon: Repeat,
                              onToggle: () =>
                                setForm((prev) => {
                                  const next = toggleExchangeAllowed(
                                    { exchangeAllowed: prev.exchangeAllowed, exchangeOnly: prev.exchangeOnly },
                                    'SELL',
                                  );
                                  return { ...prev, ...next };
                                }),
                            },
                            {
                              key: 'exchangeOnly',
                              label: 'Faqat obmen',
                              active: form.exchangeOnly,
                              Icon: ArrowLeftRight,
                              onToggle: () =>
                                setForm((prev) => {
                                  const next = toggleExchangeOnly(
                                    { exchangeAllowed: prev.exchangeAllowed, exchangeOnly: prev.exchangeOnly },
                                    'SELL',
                                  );
                                  return { ...prev, ...next };
                                }),
                            },
                          ] as const)
                    ).map(({ key, label, active, Icon, onToggle }) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={(e) => {
                          e.preventDefault();
                          onToggle();
                        }}
                        className={`flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                          active
                            ? key === 'exchangeOnly'
                              ? 'border-emerald-500 bg-emerald-500/18 text-emerald-800 dark:text-emerald-200 ring-1 ring-emerald-500/30'
                              : 'border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#111C30] text-slate-600 dark:text-[#94A3B8] hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{label}</span>
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-[#10B981]" />}
                      </button>
                    ))}
                  </div>
                  {form.type === 'SELL' && form.exchangeOnly && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 leading-relaxed">
                      «Faqat obmen» faol: e’lon bozorda «Obmen bor» filtrida va narx o‘rniga «Faqat obmen» yozuvi bilan ko‘rinadi.
                    </p>
                  )}
                </section>

                {/* 4. Images Uploader (SELL only — BUY never requires images) */}
                {form.type === 'SELL' ? (
                  <section className="wa-card p-4 sm:p-5 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      4. Media (rasmlar va GIF)
                    </h3>
                    <LocalImageUploader
                      files={selectedFiles}
                      previews={localMedia}
                      onRetryPreview={localMediaController.retryPreview}
                      onRetryUpload={localMediaController.retryUpload}
                      onCanvasFallback={localMediaController.triggerCanvasFallback}
                      onChange={setSelectedFiles}
                      disabled={submitting}
                      onWarning={(msg) => push(msg, 'info')}
                    />
                  </section>
                ) : (
                  <section className="rounded-2xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/25 px-4 py-3 text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
                    Akkaunt sotib olish e’lonida rasm yuklash talab qilinmaydi — kanalga matnli e’lon sifatida joylanadi.
                  </section>
                )}

                {/* 5. Description / Buyer Requirements */}
                <section className="wa-card p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="wa-listing-desc" className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {form.type === 'BUY' ? '4. Qanday akkaunt kerak? *' : '5. Qo‘shimcha izoh'}
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-[#64748B]">
                      {form.description.length}/1500
                    </span>
                  </div>
                  <textarea
                    id="wa-listing-desc"
                    rows={form.type === 'BUY' ? 4 : 3}
                    required={form.type === 'BUY'}
                    maxLength={1500}
                    value={form.description}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder={
                      form.type === 'BUY'
                        ? 'Masalan: Yaxshi tarkibli, kuchli futbolchilari bor, kamida 3100 strength, Google bog‘langan akkaunt kerak.'
                        : 'Konami ID holati, asosiy o‘yinchilar, murabbiy...'
                    }
                    className="wa-input w-full px-3.5 py-3 text-sm resize-none"
                  />
                </section>

                {/* 6. Stitch v3 Payment Summary Card */}
                <PaymentSummaryCard
                  feeLoading={feeLoading}
                  feeError={feeError}
                  calculatedFee={calculatedFee}
                  balanceUzs={meData?.balanceUzs ?? 0}
                  onOpenPrices={() => setTab('prices')}
                />

                {/* Browser-only Fallback Submit Button (NEVER rendered when Telegram SDK MainButton is active) */}
                {!hasTelegramMainButton && (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[52px] flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 hover:bg-emerald-500 dark:bg-[#10B981] dark:hover:bg-emerald-400 dark:text-slate-950 px-5 text-sm font-bold text-white shadow-lg shadow-emerald-600/20 active:scale-[0.99] transition-all disabled:opacity-60"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CreditCard className="h-4 w-4" />
                    )}
                    {submitting
                      ? 'Yuborilmoqda...'
                      : calculatedFee !== null
                        ? (meData?.balanceUzs ?? 0) >= calculatedFee
                          ? `Balansdan to‘lash (${formatUzs(calculatedFee)})`
                          : `To‘lov qilish (${formatUzs(calculatedFee)})`
                        : 'To‘lov qilish'}
                  </button>
                )}
              </form>

              {/* Right Column / Mobile Preview Tab: Live Marketplace Card */}
              <div
                className={`lg:col-span-5 space-y-3 lg:sticky lg:top-20 min-w-0 ${
                  addMode === 'edit' ? 'hidden lg:block' : 'block'
                }`}
              >
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    E’lon ko‘rinishi
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-[#64748B]">
                    Real vaqtda yangilanadi
                  </span>
                </div>
                {renderListingPreviewCard()}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: MY LISTINGS — Redesigned Marketplace Cards (NO uploader inside card) */}
        {tab === 'mine' && meData?.authenticated && (
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                      Mening e’lonlarim
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                      {filteredMyListings.length} ta
                    </span>
                  </div>
                  <WebAppHelpButton
                    title={WEBAPP_HELP_COPY.mineHeader.title}
                    description={WEBAPP_HELP_COPY.mineHeader.description}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setTab('add')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 dark:bg-emerald-500 dark:text-slate-950 whitespace-nowrap shrink-0"
                >
                  <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  E’lon berish
                </button>
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <div className="wa-scroll-fade-x flex-1 min-w-0">
                  <div
                    role="tablist"
                    aria-label="Mening e’lonlarim holatlari"
                    className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar snap-x snap-mandatory pr-8 py-0.5 scroll-px-2"
                  >
                    {(
                      [
                        ['ALL', 'Hammasi'],
                        ['PENDING', 'Tekshiruvda'],
                        ['ACTIVE', 'Faol'],
                        ['WAITING_PAY', 'To‘lov kutilmoqda'],
                        ['CLOSED', 'Yakunlangan'],
                      ] as const
                    ).map(([k, label]) => {
                      const active = mineFilter === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setMineFilter(k)}
                          className={`snap-start min-h-[40px] shrink-0 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
                            active ? 'wa-chip-active shadow-sm' : 'wa-chip'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <WebAppHelpButton
                  title={WEBAPP_HELP_COPY.mineTabs.title}
                  description={WEBAPP_HELP_COPY.mineTabs.description}
                />
              </div>
            </div>

            {filteredMyListings.length === 0 ? (
              <div className="wa-card p-6 sm:p-10 wa-page-enter">
                <EmptyState
                  title="Sizda ushbu bo‘limda e’lon topilmadi"
                  description="Yangi e’lon joylashtirib savdoni boshlang."
                  action={
                    <button
                      type="button"
                      onClick={() => setTab('add')}
                      className="wa-btn wa-brand-pill inline-flex items-center gap-2 px-5 text-xs font-bold shadow-sm hover:opacity-95"
                    >
                      <PlusCircle className="h-4 w-4" aria-hidden="true" />
                      E’lon berish
                    </button>
                  }
                />
              </div>
            ) : (
              <div className="wa-stagger grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {filteredMyListings.map((l) => (
                  <MyListingCard
                    key={l.id}
                    listing={l}
                    balanceUzs={meData?.balanceUzs ?? 0}
                    isHighlighted={highlightListingId !== null && l.id === highlightListingId}
                    canEdit={EDITABLE_STATUSES.has(l.status)}
                    canCancel={CANCELLABLE_STATUSES.has(l.status)}
                    busy={listingActionBusyId === l.id}
                    confirmSubmitting={confirmSubmitting}
                    paymentLoading={paymentLoading}
                    onConfirmSubmit={() => setConfirmListing(l)}
                    onMarkSold={() => void handleMarkListingSold(l)}
                    onPayFromBalance={() => void handlePayListingFromBalance(l)}
                    onPayOrder={() => {
                      setTab('payment');
                      void ensureListingPaymentOrder(l.id);
                    }}
                    onEdit={() => openEditListing(l)}
                    onCancel={() => void handleCancelListing(l)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: BALANCE, ORDERS & LEDGER — Stitch v3 */}
        {tab === 'balance' && meData?.authenticated && (
          <div className="space-y-4 wa-page-enter">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="space-y-4">
                {/* Stitch v3 Emerald Gradient Balance Hero Card */}
                <section
                  className="wa-card p-5 flex flex-col gap-3 text-white border-transparent shadow-lg"
                  style={{ background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold opacity-90">Joriy balansingiz</span>
                    <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold">
                      Faol
                    </span>
                  </div>
                  <p className="font-mono text-[30px] font-extrabold tracking-tight leading-none tabular-nums">
                    {formatUzs(meData.balanceUzs)}
                  </p>
                </section>

                {/* Top-Up Card */}
                <div className="wa-card p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-[15px] font-bold">Balansni to‘ldirish</h3>
                    <WebAppHelpButton
                      title="Balansni to‘ldirish"
                      description="Summani tanlang yoki qo‘lda kiriting va to‘lov sahifasiga o‘ting. Barcha kirim-chiqimlar serverda xavfsiz saqlanadi."
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {TOPUP_PRESETS.map((preset) => {
                      const active = topupAmount.replace(/\D/g, '') === String(preset);
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTopupAmount(String(preset))}
                          className={`wa-btn px-3 font-mono text-[13px] font-semibold tabular-nums border ${
                            active
                              ? 'wa-brand-soft border-2 border-emerald-500'
                              : 'wa-subtle-surface text-slate-800 dark:text-slate-100 hover:border-emerald-500/50'
                          }`}
                        >
                          {formatUzs(preset)}
                        </button>
                      );
                    })}
                  </div>
                  <form onSubmit={handleCreateTopup} className="space-y-3 pt-1">
                    <label htmlFor="wa-topup-input" className="sr-only">
                      To‘ldirish summasi (so‘m)
                    </label>
                    <input
                      id="wa-topup-input"
                      required
                      value={topupAmount}
                      onChange={(e) => setTopupAmount(e.target.value)}
                      placeholder="Summa (so‘m)"
                      className="wa-input w-full h-11 px-3.5 text-[15px] font-mono tabular-nums"
                    />
                    <button
                      type="submit"
                      className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-2 px-4 text-sm font-bold shadow-sm hover:opacity-95"
                    >
                      <CreditCard className="h-[18px] w-[18px]" aria-hidden="true" />
                      To‘lovga o‘tish
                    </button>
                  </form>
                </div>
              </div>

              <div className="lg:col-span-2 space-y-4">
                {/* Payment Orders */}
                <div className="wa-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-[15px] font-bold">To‘lov buyurtmalari</h3>
                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {meData.orders.length} ta
                    </span>
                  </div>
                  {meData.orders.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-5 text-center">
                      Hozircha to‘lov buyurtmalari yo‘q.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {meData.orders.map((ord) => {
                        const isOpen = OPEN_PAYMENT_STATUSES.has(ord.status);
                        return (
                          <div
                            key={ord.id}
                            className="wa-subtle-surface rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-mono text-[12px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {ord.orderCode}
                              </p>
                              <p className={`text-[11px] font-semibold ${statusTextColor(ord.status)}`}>
                                {PAYMENT_STATUS_LABEL[ord.status] || ord.status}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[13px] font-bold tabular-nums text-slate-900 dark:text-slate-100 mr-1">
                                {formatUzs(ord.uniqueAmountUzs)}
                              </span>
                              <button
                                type="button"
                                onClick={() => openPaymentView(ord, null, null)}
                                className={`min-h-[36px] rounded-xl px-3 font-semibold transition-colors ${
                                  isOpen
                                    ? 'wa-indigo-pill'
                                    : 'wa-btn-secondary'
                                }`}
                              >
                                {isOpen ? 'To‘lash' : 'Ko‘rish'}
                              </button>
                              {isOpen && (
                                <button
                                  type="button"
                                  disabled={paymentBusy}
                                  onClick={() => void handleCancelPayment(ord.id)}
                                  className="wa-btn-danger min-h-[36px] rounded-xl px-2.5 font-semibold"
                                >
                                  Bekor
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Ledger History */}
                <div className="wa-card p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-[15px] font-bold">Hamyon tarixi (Ledger)</h3>
                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">Serverdan</span>
                  </div>
                  {meData.ledger.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                      Hozircha tranzaksiyalar mavjud emas.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {meData.ledger.map((tx) => (
                        <div
                          key={tx.id}
                          className="wa-subtle-surface rounded-xl border p-3 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-[12px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {tx.reason}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatDateTime(tx.createdAt)}
                            </p>
                          </div>
                          <span
                            className={`font-mono text-[13px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
                              tx.amountUzs >= 0
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {tx.amountUzs >= 0 ? '+' : ''}
                            {formatUzs(tx.amountUzs)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: GUARANTOR ADMINS — Stitch v3 */}
        {tab === 'admins' && (
          <div className="max-w-3xl mx-auto space-y-4 wa-page-enter">
            <div className="flex items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className="font-display text-xl font-bold flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  Rasmiy garantlar
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Xavfsiz bitim uchun faqat rasmiy garant adminlar orqali savdo qiling.
                </p>
              </div>
            </div>
            {!bootstrap?.guarantors?.length ? (
              <div className="wa-card p-6 sm:p-10">
                <EmptyState
                  title="Garant adminlar hali qo‘shilmagan"
                  description="Client Admin Telegram sozlamalarida garant adminlarni kiritishi mumkin."
                />
              </div>
            ) : (
              <div className="wa-stagger grid grid-cols-1 sm:grid-cols-2 gap-4">
                {bootstrap.guarantors.map((g, idx) => {
                  const initials = g.name
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() || '')
                    .join('') || 'GA';
                  return (
                    <article key={g.id} className="wa-card p-4 flex flex-col gap-3.5">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl font-display text-lg font-extrabold ${
                            idx % 2 === 0 ? 'wa-brand-soft' : 'wa-indigo-soft'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0 flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-50 truncate">
                              {g.name}
                            </h3>
                            <BadgeCheck
                              className="h-[18px] w-[18px] shrink-0 text-emerald-500"
                              aria-hidden="true"
                            />
                          </div>
                          <p
                            className={`font-mono text-xs truncate ${
                              idx % 2 === 0
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-indigo-700 dark:text-indigo-300'
                            }`}
                          >
                            {g.telegramUsername}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Rasmiy garant
                          </p>
                        </div>
                      </div>
                      <a
                        href={g.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-2 text-sm font-bold shadow-sm hover:opacity-95"
                      >
                        <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Bog‘lanish</span>
                      </a>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 6: PRICING TIERS & CALCULATOR — Stitch v3 */}
        {tab === 'prices' && (
          <div className="max-w-3xl mx-auto space-y-4 wa-page-enter">
            <section className="wa-card p-4 sm:p-5 space-y-3">
              <div className="space-y-0.5">
                <h2 className="font-display text-base sm:text-lg font-bold">E’lon joylash tariflari</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Dinamik server tariflari bazadan olinadi.
                </p>
              </div>
              {!bootstrap?.tiers?.length ? (
                <p className="py-4 text-xs text-slate-500 dark:text-slate-400">
                  Tariflar jadvali hali belgilanmagan.
                </p>
              ) : (
                <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--wa-border)' }}>
                  <div
                    className="wa-subtle-surface px-3.5 py-2.5 grid grid-cols-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b"
                    style={{ borderColor: 'var(--wa-border)' }}
                  >
                    <span className="col-span-2">Akkaunt narxi</span>
                    <span className="text-right">To‘lov</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-white/8">
                    {bootstrap.tiers.map((tier) => (
                      <div
                        key={tier.id}
                        className="px-3.5 py-3 grid grid-cols-3 items-center text-[13px] font-mono tabular-nums"
                      >
                        <span className="col-span-2 text-slate-800 dark:text-slate-200">
                          {formatUzs(tier.minPriceUzs)} — {formatUzs(tier.maxPriceUzs)}
                        </span>
                        <span className="text-right font-bold text-emerald-700 dark:text-emerald-300">
                          {formatUzs(tier.feeUzs)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="wa-card p-4 sm:p-5 space-y-3.5">
              <h3 className="font-display text-base font-bold flex items-center gap-2">
                <Calculator className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Tezkor kalkulyator
              </h3>
              <input
                value={calcInputPrice}
                onChange={(e) => setCalcInputPrice(e.target.value)}
                placeholder="Akkaunt narxi (so‘m)"
                className="wa-input w-full h-11 px-3.5 text-[15px] font-mono tabular-nums"
              />
              <div className="wa-brand-soft rounded-xl p-4 flex items-center justify-between gap-3">
                <div className="flex flex-col">
                  <span className="text-xs font-semibold">Hisoblangan to‘lov</span>
                  <span className="text-[11px] opacity-80">Bir martalik komissiya</span>
                </div>
                <span className="font-mono text-xl font-extrabold tabular-nums">
                  {calcResultFee !== null ? formatUzs(calcResultFee) : '—'}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                To‘lov e’lon moderatsiyaga yuborilishidan oldin tasdiqlanadi. Rad etilgan holatlarda mablag‘ qoidalarga muvofiq qaytariladi.
              </p>
              <button
                type="button"
                onClick={() => setTab('add')}
                className="wa-btn wa-brand-pill w-full inline-flex items-center justify-center gap-2 text-sm font-bold shadow-sm hover:opacity-95"
              >
                <PlusCircle className="h-[18px] w-[18px]" aria-hidden="true" />
                E’lon berish
              </button>
            </section>

            {bootstrap?.settings?.ownerContactUrl && (
              <div className="wa-card p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">Bot egasi bilan aloqa</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {bootstrap.settings.ownerName || 'Administrator'}
                  </p>
                </div>
                <a
                  href={bootstrap.settings.ownerContactUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="wa-btn wa-btn-secondary inline-flex items-center gap-1.5 px-4 text-xs font-semibold"
                >
                  Bog‘lanish <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
        )}

        {/* DEDICATED PREMIUM PAYMENT VIEW (direct entry via ?tab=payment or order triggers) */}
        {tab === 'payment' && authStatus === 'authenticated' && (
          <PaymentExperience
            tenantName={bootstrap?.tenant?.name || bootstrap?.settings?.marketplaceTitle || ''}
            standaloneMode={standalonePaymentMode}
            order={activeOrder}
            listing={paymentListing}
            serverNowIso={paymentServerNow}
            loading={paymentLoading || (!activeOrder && !paymentError)}
            errorMessage={paymentError}
            onOrderUpdated={(nextOrder, nextListing, nextServerNow) => {
              setActiveOrder(nextOrder);
              if (nextListing !== undefined) setPaymentListing(nextListing);
              if (nextServerNow) setPaymentServerNow(nextServerNow);
            }}
            onCheckStatus={handleCheckPaymentDetailed}
            onPollStatus={handlePollPaymentStatus}
            onCancelOrder={handleCancelPaymentDetailed}
            onRetryPayment={
              activeOrder?.paymentType === 'LISTING_PAYMENT' &&
              (activeOrder.listingId || highlightListingId)
                ? async () => {
                    const targetListingId = activeOrder.listingId || highlightListingId;
                    if (targetListingId) await ensureListingPaymentOrder(targetListingId);
                  }
                : null
            }
            onReload={
              queryOrderId || highlightListingId
                ? () => {
                    paymentLoadedKeyRef.current = '';
                    if (queryOrderId) void loadPaymentOrderById(queryOrderId, highlightListingId);
                    else if (highlightListingId) void ensureListingPaymentOrder(highlightListingId);
                  }
                : null
            }
            onConfirmSubmitListing={handleConfirmSubmitListing}
            confirmSubmitting={confirmSubmitting}
            onDoneNavigate={() => {
              if (standalonePaymentMode) return;
              setTab(activeOrder?.paymentType === 'BALANCE_TOPUP' ? 'balance' : 'mine');
            }}
            onNotify={(msg, type) => push(msg, type || 'info')}
          />
        )}
      </main>

      {/* Stitch v3 Clean 4-Tab Mobile Bottom Navigation — strictly hidden in Standalone Payment Mode */}
      {!standalonePaymentMode && (
        <MarketplaceBottomNavigation
          activeTab={tab}
          onSelect={(k) => setTab(k)}
          items={[
            { key: 'home', label: 'Bozor', Icon: Store },
            { key: 'mine', label: 'Mening', Icon: FolderOpen, badgeCount: readyToSubmitCount },
            { key: 'balance', label: 'Balans', Icon: Wallet },
            { key: 'admins', label: 'Garant', Icon: ShieldCheck },
          ]}
        />
      )}

      {/* Listing Detail Modal */}
      <Modal
        open={Boolean(selectedListing)}
        title={
          selectedListing
            ? selectedListing.type === 'BUY'
              ? `Akkaunt sotib olish · ${selectedListing.listingCode}`
              : selectedListing.title
            : ''
        }
        onClose={() => setSelectedListing(null)}
        maxWidth="max-w-lg"
      >
        {selectedListing && (
          <div className="space-y-4">
            {selectedListing.type === 'BUY' ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-700 dark:text-sky-300">
                <ShoppingCart className="h-3.5 w-3.5" /> AKKAUNT SOTIB OLISH
              </div>
            ) : (
              <ListingImageGallery images={selectedListing.images} alt={selectedListing.title} className="h-60" />
            )}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <span className="font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {selectedListing.type === 'BUY'
                  ? `Budjet: ${formatUzs(selectedListing.priceUzs)}`
                  : selectedListing.exchangeOnly
                    ? 'Faqat obmen'
                    : formatUzs(selectedListing.priceUzs)}
              </span>
              <span className="font-mono text-xs text-slate-500">{selectedListing.listingCode}</span>
            </div>
            <p className="text-xs text-slate-500">
              {selectedListing.type === 'BUY'
                ? [
                    selectedListing.teamStrength ? `OVR ≥ ${selectedListing.teamStrength}` : null,
                    selectedListing.googleLinked ? 'Google kerak' : 'Google: farqi yo‘q',
                    selectedListing.gameCenterLinked ? 'GC kerak' : 'GC: farqi yo‘q',
                    getExchangeBadgeLabel(selectedListing, 'BUY')
                      ? 'Obmen qabul qilinadi'
                      : 'Faqat sotib olish',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : `Google: ${selectedListing.googleLinked ? 'Ulangan' : 'Ulanmagan'} · Game Center: ${selectedListing.gameCenterLinked ? 'Ulangan' : 'Ulanmagan'} · Obmen: ${getExchangeBadgeLabel(selectedListing, 'SELL') || 'Yo‘q'}`}
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {selectedListing.description}
            </p>
            {bootstrap?.guarantors && bootstrap.guarantors.length > 0 && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-emerald-600" /> Rasmiy garant adminlar
                </p>
                <div className="flex flex-wrap gap-2">
                  {bootstrap.guarantors.map((g) => (
                    <a
                      key={g.id}
                      href={g.profileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {g.name} ({g.telegramUsername})
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Edit My Listing Modal */}
      <Modal
        open={Boolean(editingListing)}
        title={`E’lonni tahrirlash · ${editingListing?.listingCode || ''}`}
        onClose={() => setEditingListing(null)}
      >
        {editingListing && (
          <form onSubmit={handleSaveEditListing} className="space-y-4">
            {editingListing.type !== 'BUY' && (
              <div>
                <label className="block text-xs font-medium mb-1">Sarlavha</label>
                <input
                  required
                  value={editDraft.title}
                  onChange={(e) => setEditDraft((p) => ({ ...p, title: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            )}
            {(editingListing.type === 'BUY' || !editDraft.exchangeOnly) && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  {editingListing.type === 'BUY' ? 'Budjet (so‘m)' : 'Narx (so‘m)'}
                </label>
                <input
                  required
                  value={editDraft.price}
                  onChange={(e) => setEditDraft((p) => ({ ...p, price: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
            )}
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editDraft.googleLinked}
                  onChange={(e) => setEditDraft((p) => ({ ...p, googleLinked: e.target.checked }))}
                />
                {editingListing.type === 'BUY' ? 'Google kerak' : 'Google'}
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editDraft.gameCenterLinked}
                  onChange={(e) => setEditDraft((p) => ({ ...p, gameCenterLinked: e.target.checked }))}
                />
                {editingListing.type === 'BUY' ? 'GC kerak' : 'Game Center'}
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editDraft.exchangeAllowed}
                  onChange={() =>
                    setEditDraft((p) => ({
                      ...p,
                      ...toggleExchangeAllowed(
                        { exchangeAllowed: p.exchangeAllowed, exchangeOnly: p.exchangeOnly },
                        editingListing.type,
                      ),
                    }))
                  }
                />
                {editingListing.type === 'BUY' ? 'Obmen qabul qilinadi' : 'Obmen mumkin'}
              </label>
              {editingListing.type !== 'BUY' && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editDraft.exchangeOnly}
                    onChange={() =>
                      setEditDraft((p) => ({
                        ...p,
                        ...toggleExchangeOnly(
                          { exchangeAllowed: p.exchangeAllowed, exchangeOnly: p.exchangeOnly },
                          editingListing.type,
                        ),
                      }))
                    }
                  />
                  Faqat obmen
                </label>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {editingListing.type === 'BUY' ? 'Qanday akkaunt kerak? (Talab)' : 'Izoh'}
              </label>
              <textarea
                rows={3}
                required={editingListing.type === 'BUY'}
                value={editDraft.description}
                onChange={(e) => setEditDraft((p) => ({ ...p, description: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            {editingListing.type !== 'BUY' && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                <ServerImageUploader
                  listingId={editingListing.id}
                  items={
                    editingListing.imageItems ||
                    editingListing.images.map((url, idx) => ({
                      id: idx,
                      url,
                      mimeType: 'image/jpeg',
                      fileName: null,
                      fileSize: 0,
                      sortOrder: idx,
                      isBinary: false,
                    }))
                  }
                  getHeaders={() => buildAuthHeaders()}
                  onChange={(nextItems) => {
                    setEditingListing((prev) =>
                      prev
                        ? {
                            ...prev,
                            imageItems: nextItems,
                            images: nextItems.map((i) => i.url),
                          }
                        : null,
                    );
                    void loadStore();
                    void loadListings();
                  }}
                  onNotify={(msg, type) => push(msg, type || 'info')}
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingListing(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={listingActionBusyId === editingListing.id}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Confirm Submit Listing Preview Modal (READY_TO_SUBMIT) */}
      <Modal
        open={Boolean(confirmListing)}
        title={`Tasdiqlash · #${confirmListing?.listingCode || ''}`}
        onClose={() => setConfirmListing(null)}
      >
        {confirmListing && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
              ✅ To‘lov tasdiqlandi! E’loningizni moderatsiyaga yuborish uchun quyidagi ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.
            </div>
            {confirmListing.type !== 'BUY' && confirmListing.images?.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {confirmListing.images.slice(0, 6).map((imgUrl, idx) => (
                  <button
                    key={`${confirmListing.id}-preview-${idx}`}
                    type="button"
                    onClick={() => setConfirmLightboxIdx(idx)}
                    aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                    className="group aspect-square overflow-hidden rounded-xl bg-slate-100 dark:bg-[#111C30] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <ImageWithFallback
                      src={imgUrl}
                      alt={confirmListing.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </button>
                ))}
              </div>
            )}
            <div className="rounded-2xl border border-slate-200 dark:border-[#1E293B] bg-slate-50/80 dark:bg-[#111C30] p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Tur</span>
                <span className="font-semibold">
                  {confirmListing.type === 'BUY' ? 'Akkaunt sotib olish' : 'Akkaunt sotish'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">
                  {confirmListing.type === 'BUY' ? 'Budjet' : 'Narx'}
                </span>
                <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {confirmListing.exchangeOnly ? 'Faqat obmen' : formatUzs(confirmListing.priceUzs)}
                </span>
              </div>
              {confirmListing.teamStrength && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Tarkib kuchi (OVR)</span>
                  <span className="font-mono font-semibold tabular-nums">{confirmListing.teamStrength}</span>
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {confirmListing.googleLinked && (
                  <span className="rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px]">
                    Google
                  </span>
                )}
                {confirmListing.gameCenterLinked && (
                  <span className="rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px]">
                    Game Center
                  </span>
                )}
                {(() => {
                  const confirmExchangeLabel = getExchangeBadgeLabel(confirmListing, confirmListing.type);
                  if (!confirmExchangeLabel) return null;
                  return (
                    <span className="rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px]">
                      {confirmExchangeLabel}
                    </span>
                  );
                })()}
              </div>
              {confirmListing.description && (
                <p className="pt-2 border-t border-slate-200/70 dark:border-slate-800 whitespace-pre-wrap text-slate-700 dark:text-slate-300">
                  {confirmListing.description}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={confirmSubmitting}
                onClick={() => void handleConfirmSubmitListing(confirmListing.id)}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {confirmSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Tasdiqlash (Moderatsiyaga yuborish)
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={confirmSubmitting}
                  onClick={() => {
                    const target = confirmListing;
                    setConfirmListing(null);
                    openEditListing(target);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Pencil className="h-3.5 w-3.5" /> Tahrirlash
                </button>
                <button
                  type="button"
                  disabled={confirmSubmitting}
                  onClick={() => {
                    const target = confirmListing;
                    setConfirmListing(null);
                    void handleCancelListing(target);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Bekor qilish
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <MediaLightbox
        open={previewLightboxOpen}
        initialIndex={0}
        onClose={() => setPreviewLightboxOpen(false)}
        title={form.title || 'E’lon ko‘rinishi'}
        items={localMedia
          .filter((item) => Boolean(item.localPreview || item.url))
          .map((item, idx) => ({
            id: item.id,
            url: item.localPreview || item.url || '',
            fallbackUrl: item.localPreview && item.url ? item.url : null,
            alt: item.filename || `Rasm ${idx + 1}`,
            fileName: item.filename,
            mimeType: item.mimeType,
            isGif: item.isGif,
          }))}
      />

      <MediaLightbox
        open={confirmLightboxIdx !== null && Boolean(confirmListing?.images?.length)}
        initialIndex={confirmLightboxIdx ?? 0}
        onClose={() => setConfirmLightboxIdx(null)}
        title={confirmListing?.title || 'Tasdiqlash'}
        items={(confirmListing?.images || []).map((url, idx) => ({
          url,
          alt: `${confirmListing?.title || 'Rasm'} (${idx + 1})`,
        }))}
      />

      <ToastHost toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
