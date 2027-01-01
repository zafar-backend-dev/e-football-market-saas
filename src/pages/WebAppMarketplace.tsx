import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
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
  Gift,
  Loader2,
  Moon,
  Pencil,
  Plus,
  PlusCircle,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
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
import { WaButton, WaChip, WaFreeBadge, WaStatusPill } from '../components/webapp/wa-primitives.tsx';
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
  isFreeFee,
  PAYMENT_STATUS_LABEL,
  statusTextColor,
} from '../lib/format.ts';
import { validateListingTitle } from '../lib/listing-validation.ts';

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
  openTelegramLink?: (url: string) => void;
  openLink?: (url: string) => void;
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
  const [refreshSpinTick, setRefreshSpinTick] = useState(0);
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
    const isFreeSubmission = calculatedFee !== null && isFreeFee(calculatedFee);
    const isBalanceEnough =
      calculatedFee !== null && (meData?.balanceUzs ?? 0) >= calculatedFee;
    const label = isFreeSubmission
      ? 'Bepul joylashtirish'
      : calculatedFee !== null
        ? isBalanceEnough
          ? `Balansdan to‘lash (${formatUzs(calculatedFee)})`
          : `To‘lov qilish (${formatUzs(calculatedFee)})`
        : 'Davom etish';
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
    if (mineFilter === 'WAITING_PAY') {
      return rows.filter((l) => l.status === 'PENDING_PAYMENT' && !isFreeFee(l.feeUzs));
    }
    return rows.filter((l) => ['SOLD', 'EXCHANGED', 'REJECTED', 'DELETED'].includes(l.status));
  }, [meData?.listings, mineFilter]);

  const allTiersFree = useMemo(() => {
    const tiers = bootstrap?.tiers || [];
    return tiers.length > 0 && tiers.every((t) => isFreeFee(t.feeUzs));
  }, [bootstrap?.tiers]);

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
          isFree?: boolean;
          order?: WebAppOrder;
          listing?: PaymentListingSummary | null;
          error?: string;
          message?: string;
          serverNow?: string;
        };
        if (d.isFree) {
          setActiveOrder(null);
          setPaymentError(null);
          setPaymentLoading(false);
          setTab('mine');
          if (d.listing) {
            setConfirmListing((prev) =>
              prev && prev.id === d.listing!.id
                ? { ...prev, ...d.listing!, feeUzs: 0, status: 'READY_TO_SUBMIT' }
                : prev,
            );
          }
          push('E’lon joylash bepul! To‘lov talab qilinmaydi — endi tasdiqlab yuboring.', 'success');
          void loadStore();
          return;
        }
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
    [activeSlug, buildAuthHeaders, loadStore, openPaymentView, push],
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
    if (!isBuy) {
      const titleCheck = validateListingTitle(trimmedTitle, {
        required: true,
        minLength: 4,
        maxLength: 120,
      });
      if (!titleCheck.ok) {
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
        setAddMode('edit');
        push(titleCheck.error, 'error');
        return;
      }
    } else if (trimmedTitle.length > 0) {
      const titleCheck = validateListingTitle(trimmedTitle, {
        required: false,
        minLength: 4,
        maxLength: 120,
      });
      if (!titleCheck.ok) {
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
        setAddMode('edit');
        push(titleCheck.error, 'error');
        return;
      }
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
    if (isBuy) {
      const descCheck = validateListingTitle(trimmedDesc, {
        required: true,
        minLength: 4,
        maxLength: 1500,
        fieldLabel: 'Qidirilayotgan akkaunt tavsifi',
        allowNewlines: true,
      });
      if (!descCheck.ok) {
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('warning');
        setAddMode('edit');
        push(descCheck.error, 'error');
        return;
      }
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
        isFree?: boolean;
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
        push(
          d.isFree
            ? 'E’loningiz bepul qabul qilindi! Endi ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.'
            : 'To‘lov balansdan yechildi. Endi ma’lumotlarni tekshirib, «Tasdiqlash» tugmasini bosing.',
          'success',
        );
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
        isFree?: boolean;
        error?: string;
        listing?: MarketplaceListing;
      };
      if (!res.ok) {
        push(d.error || 'E’lonni tasdiqlashga o‘tkazib bo‘lmadi.', 'error');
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
      push(
        d.isFree
          ? 'E’loningiz bepul! Moderatsiyaga yuborish uchun «Tasdiqlash» tugmasini bosing.'
          : 'To‘lov balansdan yechildi! Moderatsiyaga yuborish uchun «Tasdiqlash» tugmasini bosing.',
        'success',
      );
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
  const openTelegramExternalUrl = (url: string) => {
    const wa = window.Telegram?.WebApp;
    if (wa?.openTelegramLink && url.startsWith('https://t.me/')) {
      wa.openTelegramLink(url);
      return;
    }
    if (wa?.openLink) {
      wa.openLink(url);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };
  const getListingContactUrls = (listing: { listingCode: string; ownerUsername?: string | null }) => {
    const cleanBot = (bootstrap?.bot?.botUsername || '').replace(/^@+/, '');
    const cleanSeller = (listing.ownerUsername || '').replace(/^@+/, '');
    const sellerUrl = cleanSeller
      ? `https://t.me/${cleanSeller}`
      : cleanBot
        ? `https://t.me/${cleanBot}?start=listing_${encodeURIComponent(listing.listingCode)}`
        : '';
    const garantUrl =
      bootstrap?.guarantors?.[0]?.profileUrl ||
      (cleanBot ? `https://t.me/${cleanBot}?start=garant_${encodeURIComponent(listing.listingCode)}` : '');
    return { sellerUrl, garantUrl };
  };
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

  const botTitle = bootstrap?.settings?.marketplaceTitle || 'eFootball Bozor';
  const botSubtitle = bootstrap?.bot?.botUsername ? `@${bootstrap.bot.botUsername}` : 'eFootball Bozor';
  const addStepReady =
    form.type === 'BUY'
      ? form.description.trim().length > 0 && parsedFormPrice > 0
      : form.title.trim().length > 0 && (form.exchangeOnly || parsedFormPrice > 0);
  const addStepSubtitle =
    addMode === 'preview'
      ? '3-qadam · Tekshiruv'
      : addStepReady
        ? '2-qadam · Ma’lumot'
        : '1-qadam · E’lon turi';
  const showBottomNav = !standalonePaymentMode && tab !== 'payment' && tab !== 'add';

  return (
    <div
      className="wa-shell min-h-screen overflow-x-clip bg-[var(--wa-bg)] text-[var(--wa-text-primary)] transition-colors duration-200"
    >
      <div
        className={`min-h-screen max-w-md mx-auto flex flex-col sm:border-x sm:border-[var(--wa-border)] bg-[var(--wa-bg)] ${
          standalonePaymentMode || tab === 'payment'
            ? 'pb-[max(1.5rem,env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))] pt-[max(env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))]'
            : tab === 'add'
              ? 'pb-[calc(6.5rem+max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px)))]'
              : 'pb-[calc(6.25rem+max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px)))]'
        }`}
      >
        {/* Stitch Zafar Bot — Bozor Sticky App Header */}
        {!standalonePaymentMode && tab !== 'payment' && (
          <header
            className="sticky top-0 z-30 bg-[var(--wa-elevated)] border-b border-[var(--wa-border)] px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))] flex items-center justify-between gap-2"
          >
            {/* LEFT SLOT */}
            {tab === 'home' && (
              <button
                type="button"
                onClick={() => setTab('home')}
                className="flex items-center gap-2.5 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 rounded-xl"
              >
                <span className="wa-brand-pill wa-anim-float w-10 h-10 rounded-[12px] flex items-center justify-center shadow-sm shrink-0">
                  <Gamepad2 className="h-[20px] w-[20px]" aria-hidden="true" />
                </span>
                <span className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    {botTitle}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--wa-text-muted)] truncate">
                    {botSubtitle}
                  </span>
                </span>
              </button>
            )}

            {tab === 'add' && (
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setTab('home')}
                  aria-label="Orqaga"
                  className="w-9 h-9 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] flex items-center justify-center shrink-0 hover:border-emerald-500/40 transition-colors"
                >
                  <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                <div className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    Yangi e’lon
                  </span>
                  <span className="text-[11px] font-medium text-[var(--wa-text-muted)] truncate">
                    {addStepSubtitle}
                  </span>
                </div>
              </div>
            )}

            {tab === 'mine' && (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="wa-brand-pill w-9 h-9 rounded-xl flex items-center justify-center shadow-sm shrink-0">
                  <FolderOpen className="h-[20px] w-[20px]" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    Mening e’lonlarim
                  </span>
                  <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums truncate">
                    {meData?.authenticated ? `${filteredMyListings.length} ta e’lon` : 'Shaxsiy kabinet'}
                  </span>
                </div>
              </div>
            )}

            {tab === 'balance' && (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="wa-brand-pill w-9 h-9 rounded-xl flex items-center justify-center shadow-sm shrink-0">
                  <Wallet className="h-[20px] w-[20px]" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    Hamyon va Balans
                  </span>
                  <span className="font-mono text-[11px] text-[var(--wa-text-muted)] truncate">
                    {botTitle}
                  </span>
                </div>
              </div>
            )}

            {tab === 'admins' && (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="wa-brand-pill w-9 h-9 rounded-xl flex items-center justify-center shadow-sm shrink-0">
                  <ShieldCheck className="h-[20px] w-[20px]" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    Rasmiy Garantlar
                  </span>
                  <span className="text-[11px] text-[var(--wa-text-muted)] truncate">
                    Xavfsiz bitim kafolati
                  </span>
                </div>
              </div>
            )}

            {tab === 'prices' && (
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setTab('home')}
                  aria-label="Orqaga"
                  className="w-9 h-9 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-card)] text-[var(--wa-text-primary)] flex items-center justify-center shrink-0 hover:border-emerald-500/40 transition-colors"
                >
                  <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                <div className="flex flex-col min-w-0">
                  <span className="font-display font-bold text-[15px] leading-tight text-[var(--wa-text-primary)] truncate">
                    Narxlar va Kalkulyator
                  </span>
                  <span className="text-[11px] text-[var(--wa-text-muted)] truncate">
                    Dinamik server tariflari
                  </span>
                </div>
              </div>
            )}

            {/* RIGHT SLOT */}
            <div className="flex items-center gap-1.5 shrink-0">
              {tab === 'home' && meData?.authenticated && (
                <button
                  type="button"
                  onClick={() => setTab('balance')}
                  className="wa-brand-soft inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold tabular-nums whitespace-nowrap transition-transform active:scale-95"
                  title="Balans"
                >
                  <Wallet className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                  <span>{formatUzs(meData.balanceUzs)}</span>
                </button>
              )}

              {tab === 'home' && (
                <button
                  type="button"
                  onClick={() => setTab('prices')}
                  aria-label="Narxlar va kalkulyator"
                  className="w-9 h-9 rounded-[12px] border border-[var(--wa-border)] bg-[var(--wa-surface-subtle)] text-[var(--wa-text-secondary)] flex items-center justify-center transition-all hover:bg-[var(--wa-surface)] active:scale-95"
                >
                  <Calculator className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              )}

              {tab === 'mine' && (
                <button
                  type="button"
                  onClick={() => setTab('add')}
                  className="wa-brand-pill px-3 py-1.5 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap active:scale-95 transition-transform"
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Yangi</span>
                </button>
              )}

              {tab === 'add' && (
                <WebAppHelpButton
                  title="Yangi e’lon"
                  description="E’lon berish 3 bosqichdan iborat: tur, ma’lumot va tekshiruv. To‘lov server tarifidan avtomatik olinadi."
                />
              )}

              {tab === 'balance' && (
                <WebAppHelpButton
                  title="Balansni to‘ldirish"
                  description="Balansni to‘ldirish Uzcard/Humo orqali avtomatik amalga oshadi. Barcha kirim-chiqimlar serverda saqlanadi."
                />
              )}

              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Mavzuni almashtirish"
                className="w-9 h-9 rounded-[12px] border border-[var(--wa-border)] bg-[var(--wa-surface-subtle)] text-[var(--wa-text-secondary)] flex items-center justify-center transition-all hover:bg-[var(--wa-surface)] active:scale-95"
              >
                {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
              </button>
            </div>
          </header>
        )}

        <main className={standalonePaymentMode || tab === 'payment' ? 'flex-1 w-full' : 'flex-1 px-4 pt-4 flex flex-col gap-4'}>
          {/* Tenant selector only in multi-tenant browser mode */}
          {!standalonePaymentMode && tab === 'home' && tenants.length > 1 && !window.Telegram?.WebApp?.initData && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-card)] px-3 py-2">
              <span className="text-[12px] text-[var(--wa-text-muted)]">Bozorni tanlang</span>
              <select
                value={activeSlug}
                onChange={(e) => navigate(`/webapp/${e.target.value}`)}
                className="wa-input h-8 px-2 text-xs max-w-[160px]"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.slug} className="dark:bg-[#0F172A]">
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Safe Browser Notice */}
          {!standalonePaymentMode && showBrowserNotice && tab === 'home' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-800 dark:text-amber-200 leading-snug">
              <span>
                Ommaviy katalog rejimi. E’lon berish va balans uchun Telegram botdan kiring.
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

          {/* TAB 1: HOME / CATALOG — Zafar Bot Bozor (Stitch) */}
          {tab === 'home' && (
            <div className="flex flex-col gap-4 wa-page-enter">
              {/* Section Bar: pulsing dot + Faol e’lonlar (N) + pill Yangilash */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full bg-[var(--wa-accent)] wa-dot-pulse shrink-0"
                    aria-hidden="true"
                  />
                  <h1 className="font-display text-[16px] font-semibold text-[var(--wa-text-primary)] truncate">
                    Faol e’lonlar{' '}
                    <span className="font-mono tabular-nums text-[var(--wa-text-secondary)]">
                      ({listingsLoading && listings.length === 0 ? '…' : listingsTotal})
                    </span>
                  </h1>
                  {allTiersFree && <WaFreeBadge label="Bepul" />}
                </div>
                <button
                  type="button"
                  disabled={listingsLoading}
                  onClick={() => {
                    setRefreshSpinTick((t) => t + 1);
                    void loadListings({ page: 1, append: false });
                  }}
                  className="wa-brand-soft inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-full transition-transform hover:opacity-90 active:scale-95 disabled:opacity-60 shrink-0"
                >
                  <RefreshCw
                    key={refreshSpinTick}
                    className={`h-[14px] w-[14px] ${
                      listingsLoading ? 'animate-spin' : refreshSpinTick > 0 ? 'wa-spin-once' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>Yangilash</span>
                </button>
              </div>

              {/* Search + Help */}
              <div className="flex items-center gap-2">
                <MarketplaceSearch
                  value={search}
                  onChange={setSearch}
                  placeholder="O‘yinchi ID yoki kod..."
                />
                <WebAppHelpButton
                  title={WEBAPP_HELP_COPY.marketHeader.title}
                  description={WEBAPP_HELP_COPY.marketHeader.description}
                />
              </div>

              {/* Clean Filter Chips */}
              <MarketplaceCategoryFilter
                filterType={filterType}
                onlyExchange={onlyExchange}
                onSelectFilterType={setFilterType}
                onToggleExchange={() => setOnlyExchange((p) => !p)}
              />

              {listingsError && (
                <div className="wa-card border-rose-500/35 px-4 py-3 flex items-center justify-between gap-2 text-[12px] text-rose-700 dark:text-rose-300">
                  <span>{listingsError}</span>
                  <button
                    type="button"
                    onClick={() => void loadListings({ page: 1, append: false })}
                    className="font-semibold underline hover:no-underline shrink-0"
                  >
                    Qayta
                  </button>
                </div>
              )}

              {listingsLoading && listings.length === 0 ? (
                <div className="flex flex-col gap-4">
                  <MarketplaceCardSkeleton />
                  <MarketplaceCardSkeleton />
                </div>
              ) : listings.length === 0 ? (
                <div className="wa-card p-6">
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
                          className="wa-btn border border-[var(--wa-border)] bg-[var(--wa-card)] px-5 text-[13px] font-semibold text-[var(--wa-text-primary)]"
                        >
                          Filtrlarni tozalash
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setTab('add')}
                          className="wa-btn wa-brand-pill inline-flex items-center gap-1.5 px-5 text-[13px] font-semibold"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          E’lon berish
                        </button>
                      )
                    }
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <div
                    className={`wa-stagger flex flex-col gap-4 transition-opacity ${
                      listingsLoading ? 'opacity-65' : 'opacity-100'
                    }`}
                  >
                    {listings.map((item) => {
                      const { sellerUrl, garantUrl } = getListingContactUrls(item);
                      return (
                        <MarketplaceListingCard
                          key={`${item.id}-${refreshSpinTick}`}
                          item={item}
                          sellerUrl={sellerUrl}
                          garantUrl={garantUrl}
                          onOpenExternal={openTelegramExternalUrl}
                          onContactGarantFallback={() => setTab('admins')}
                          onCreateListing={() => setTab('add')}
                          onCopyCode={(code) => {
                            if (navigator.clipboard?.writeText) {
                              void navigator.clipboard.writeText(code).catch(() => {});
                            }
                            window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('light');
                            push(`ID nusxalandi: ${code}`, 'success');
                          }}
                          onClick={(clicked) => {
                            const full = listings.find((l) => l.id === clicked.id) || item;
                            setSelectedListing(full);
                          }}
                        />
                      );
                    })}
                  </div>
                  {listingsHasMore && (
                    <button
                      type="button"
                      disabled={listingsLoading}
                      onClick={() => void loadListings({ page: listingsPage + 1, append: true })}
                      className="wa-btn w-full inline-flex items-center justify-center gap-2 border border-[var(--wa-border)] bg-[var(--wa-card)] text-[13px] font-semibold text-[var(--wa-text-primary)] disabled:opacity-60"
                    >
                      {listingsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Yana yuklash
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Loading Auth State for Private Tabs */}
          {isPrivateTab && authStatus === 'checking' && (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-[var(--wa-text-muted)]">
              <Loader2 className="h-6 w-6 animate-spin text-[var(--wa-accent)]" />
              <p className="text-xs">Telegram orqali xavfsiz tekshirilmoqda...</p>
            </div>
          )}

          {/* Require Verified Telegram Session for Private Tabs */}
          {isPrivateTab && authStatus !== 'checking' && !meData?.authenticated && renderTelegramRequiredCard()}

          {/* TAB 2: ADD LISTING — Exact Stitch v3 Vertical Stack + Sticky Submit Bar */}
          {tab === 'add' && meData?.authenticated && (
            <div className="flex flex-col gap-4 wa-page-enter">
              {/* Stepper Progress Card */}
              {(() => {
                const progressPct = addMode === 'preview' ? 100 : addStepReady ? 66 : 33;
                return (
                  <div className="wa-card p-3.5 flex flex-col gap-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setAddMode('edit')}
                        className={`py-2 px-2 rounded-xl text-[12px] font-semibold text-center transition-all ${
                          addMode === 'edit' && !addStepReady
                            ? 'wa-brand-pill'
                            : 'wa-subtle-surface text-[var(--wa-text-muted)]'
                        }`}
                      >
                        1. Tur
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddMode('edit')}
                        className={`py-2 px-2 rounded-xl text-[12px] font-semibold text-center transition-all ${
                          addMode === 'edit' && addStepReady
                            ? 'wa-brand-pill'
                            : 'wa-subtle-surface text-[var(--wa-text-muted)]'
                        }`}
                      >
                        2. Ma’lumot
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddMode('preview')}
                        className={`py-2 px-2 rounded-xl text-[12px] font-semibold text-center transition-all inline-flex items-center justify-center gap-1 ${
                          addMode === 'preview'
                            ? 'wa-brand-pill'
                            : 'wa-subtle-surface text-[var(--wa-text-muted)]'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        3. Tekshiruv
                      </button>
                    </div>
                    <div className="wa-subtle-surface w-full h-1.5 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${progressPct}%`, backgroundColor: 'var(--wa-accent)' }}
                      />
                    </div>
                  </div>
                );
              })()}

              <form
                ref={formRef}
                onSubmit={handleSubmitListing}
                className={`flex flex-col gap-4 ${addMode === 'preview' ? 'hidden' : 'flex'}`}
              >
                {/* 1. Interactive Listing Type Selector Cards */}
                <section className="wa-card p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                      E’lon turini tanlang
                    </h2>
                    <WebAppHelpButton
                      title="E’lon turi"
                      description="Sotishda rasm va obmen qo‘shish mumkin. Sotib olishda faqat obmen o‘chiriladi."
                    />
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
                <section className="wa-card p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                      {form.type === 'BUY' ? 'Xarid talablari' : 'Asosiy ma’lumotlar'}
                    </h2>
                    <span className="font-mono text-[11px] text-[var(--wa-text-muted)]">
                      Server tarifi
                    </span>
                  </div>

                  {form.type === 'SELL' && (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="wa-listing-title" className="text-[12px] font-semibold text-[var(--wa-text-muted)]">
                          Sarlavha
                        </label>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--wa-text-muted)]">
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
                        className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[14px]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <label htmlFor="wa-listing-price" className="text-[12px] font-semibold text-[var(--wa-text-muted)] truncate">
                        {form.type === 'BUY' ? 'Budjet (so‘m)' : 'Narx (so‘m)'}
                      </label>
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
                            ? '500000'
                            : form.exchangeOnly
                              ? 'Obmen'
                              : '299000'
                        }
                        className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[14px] font-mono tabular-nums disabled:opacity-50"
                      />
                      {(form.type === 'BUY' || !form.exchangeOnly) && parsedFormPrice > 0 && (
                        <p className="font-mono text-[11px] tabular-nums text-[var(--wa-accent-soft-text)] truncate">
                          {formatUzs(parsedFormPrice)}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col gap-1 min-w-0">
                      <label htmlFor="wa-listing-ovr" className="text-[12px] font-semibold text-[var(--wa-text-muted)] truncate">
                        Jamoa kuchi (OVR)
                      </label>
                      <input
                        id="wa-listing-ovr"
                        type="number"
                        inputMode="numeric"
                        min={1000}
                        max={4000}
                        value={form.teamStrength}
                        onChange={(e) => setForm((prev) => ({ ...prev, teamStrength: e.target.value }))}
                        placeholder={form.type === 'BUY' ? '3100' : '3180'}
                        className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[14px] font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Clean Pill Toggle Chips */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(
                      form.type === 'BUY'
                        ? ([
                            {
                              key: 'googleLinked',
                              label: form.googleLinked ? 'Google kerak' : 'Google',
                              active: form.googleLinked,
                              Icon: ShieldCheck,
                              onToggle: () => setForm((prev) => ({ ...prev, googleLinked: !prev.googleLinked })),
                            },
                            {
                              key: 'gameCenterLinked',
                              label: form.gameCenterLinked ? 'GC kerak' : 'Game Center',
                              active: form.gameCenterLinked,
                              Icon: Gamepad2,
                              onToggle: () => setForm((prev) => ({ ...prev, gameCenterLinked: !prev.gameCenterLinked })),
                            },
                            {
                              key: 'exchangeAllowed',
                              label: 'Obmen qabul',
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
                              label: 'Google',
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
                        className={`px-3 py-1.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 transition-all ${
                          active
                            ? 'wa-brand-soft'
                            : 'wa-subtle-surface border border-[var(--wa-border)] text-[var(--wa-text-muted)]'
                        }`}
                      >
                        {active ? (
                          <Check className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                        ) : (
                          <Icon className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                        )}
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                  {form.type === 'SELL' && form.exchangeOnly && (
                    <p className="text-[11px] text-[var(--wa-accent-soft-text)] leading-relaxed">
                      «Faqat obmen» faol: e’lon bozorda narx o‘rniga «Faqat obmen» yozuvi bilan ko‘rinadi.
                    </p>
                  )}
                </section>

                {/* 3. Media Uploader (SELL only) */}
                {form.type === 'SELL' ? (
                  <section className="wa-card p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                        Media yuklash ({selectedFiles.length}/8)
                      </h2>
                      <WebAppHelpButton
                        title="Media yuklash"
                        description="Birinchi rasm avtomatik «Asosiy rasm» sifatida Bozor kartasida ko‘rinadi."
                      />
                    </div>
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
                  <section className="wa-card border-indigo-500/25 px-4 py-3 text-[12px] text-[var(--wa-indigo-soft-text)] leading-relaxed">
                    Akkaunt sotib olish e’lonida rasm yuklash talab qilinmaydi — kanalga matnli e’lon sifatida joylanadi.
                  </section>
                )}

                {/* 4. Description / Buyer Requirements */}
                <section className="wa-card p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="wa-listing-desc" className="font-display font-bold text-[15px] text-[var(--wa-text-primary)]">
                      {form.type === 'BUY' ? 'Qanday akkaunt kerak? *' : 'Qo‘shimcha izoh'}
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--wa-text-muted)]">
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
                        ? 'Masalan: Yaxshi tarkibli, kamida 3100 strength, Google bog‘langan akkaunt kerak.'
                        : 'Konami ID holati, asosiy o‘yinchilar, murabbiy...'
                    }
                    className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[14px] resize-none"
                  />
                </section>

                {/* 5. Server Fee Summary Card */}
                <PaymentSummaryCard
                  feeLoading={feeLoading}
                  feeError={feeError}
                  calculatedFee={calculatedFee}
                  balanceUzs={meData?.balanceUzs ?? 0}
                  onOpenPrices={() => setTab('prices')}
                />
              </form>

              {/* Step 3: Live Preview */}
              {addMode === 'preview' && (
                <div className="flex flex-col gap-3 wa-page-enter">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[13px] font-semibold text-[var(--wa-text-primary)]">
                      E’lon ko‘rinishi
                    </span>
                    <span className="text-[11px] text-[var(--wa-text-muted)]">
                      Real vaqtda yangilanadi
                    </span>
                  </div>
                  {renderListingPreviewCard()}
                </div>
              )}

              {/* Fixed Bottom Glass Submit Bar (Browser fallback ONLY — NEVER duplicate Telegram MainButton!) */}
              {!hasTelegramMainButton && (
                <div className="fixed bottom-0 inset-x-0 z-30 wa-glass border-t border-[var(--wa-border)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))]">
                  <div className="max-w-md mx-auto">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => formRef.current?.requestSubmit()}
                      className={`wa-btn wa-btn-sheen w-full font-display font-bold text-[14px] flex items-center justify-center gap-2 shadow-sm hover:opacity-95 disabled:opacity-60 ${
                        calculatedFee !== null && isFreeFee(calculatedFee)
                          ? 'wa-free-badge'
                          : 'wa-brand-pill'
                      }`}
                    >
                      {submitting ? (
                        <Loader2 className="h-[18px] w-[18px] animate-spin" />
                      ) : calculatedFee !== null && isFreeFee(calculatedFee) ? (
                        <Sparkles className="h-[18px] w-[18px]" />
                      ) : (
                        <CheckCircle2 className="h-[18px] w-[18px]" />
                      )}
                      <span>
                        {submitting
                          ? 'Yuborilmoqda...'
                          : calculatedFee !== null && isFreeFee(calculatedFee)
                            ? 'Bepul joylashtirish'
                            : calculatedFee !== null
                              ? (meData?.balanceUzs ?? 0) >= calculatedFee
                                ? `Balansdan to‘lash (${formatUzs(calculatedFee)})`
                                : `To‘lov qilish (${formatUzs(calculatedFee)})`
                              : 'Moderatsiyaga yuborish'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: MY LISTINGS — Exact Stitch v3 Mening (NO uploader inside card) */}
          {tab === 'mine' && meData?.authenticated && (
            <div className="flex flex-col gap-4 wa-page-enter">
              {/* Status Filter Chips */}
              <div
                role="tablist"
                aria-label="Mening e’lonlarim holatlari"
                className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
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
                      className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-all ${
                        active ? 'wa-chip-active shadow-sm' : 'wa-chip'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {filteredMyListings.length === 0 ? (
                <section className="wa-card p-8 flex flex-col items-center text-center gap-3 wa-page-enter">
                  <div className="wa-brand-soft w-14 h-14 rounded-2xl flex items-center justify-center">
                    <FolderOpen className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                    E’lonlar topilmadi
                  </h2>
                  <p className="text-[13px] max-w-[260px] text-[var(--wa-text-muted)]">
                    Hozircha ushbu bo‘limda e’lonlar mavjud emas. Yangi e’lon joylab savdoni boshlang.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('add')}
                    className="wa-btn wa-brand-pill px-5 inline-flex items-center gap-1.5 text-[13px] font-semibold mt-1"
                  >
                    <Plus className="h-[18px] w-[18px]" aria-hidden="true" />
                    <span>E’lon berish</span>
                  </button>
                </section>
              ) : (
                <div className="wa-stagger flex flex-col gap-4">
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

          {/* TAB 4: BALANCE, ORDERS & LEDGER — Exact Stitch v3 */}
          {tab === 'balance' && meData?.authenticated && (
            <div className="flex flex-col gap-4 wa-page-enter">
              {/* Balance Hero Card */}
              <section
                className="wa-card p-5 flex flex-col gap-4 text-white border-transparent shadow-lg"
                style={{ background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold opacity-90">Joriy balansingiz</span>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-white/18">
                    Faol
                  </span>
                </div>
                <div className="font-mono font-extrabold text-[30px] tracking-tight leading-none tabular-nums">
                  {formatUzs(meData.balanceUzs)}
                </div>
              </section>

              {/* Top-Up Card */}
              <section className="wa-card p-4 flex flex-col gap-3.5">
                <h2 className="font-display font-bold text-[15px] text-[var(--wa-text-primary)]">
                  Balansni to‘ldirish
                </h2>

                <div className="grid grid-cols-2 gap-2">
                  {TOPUP_PRESETS.map((preset) => {
                    const active = topupAmount.replace(/\D/g, '') === String(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTopupAmount(String(preset))}
                        className={`wa-btn py-2.5 px-3 text-[13px] font-mono font-semibold tabular-nums ${
                          active
                            ? 'wa-brand-soft border-2 border-emerald-500'
                            : 'wa-subtle-surface border border-[var(--wa-border)] text-[var(--wa-text-primary)]'
                        }`}
                      >
                        {formatUzs(preset)}
                      </button>
                    );
                  })}
                </div>

                <form onSubmit={handleCreateTopup} className="flex flex-col gap-3">
                  <label htmlFor="wa-topup-input" className="sr-only">
                    To‘ldirish summasi (so‘m)
                  </label>
                  <input
                    id="wa-topup-input"
                    required
                    value={topupAmount}
                    onChange={(e) => setTopupAmount(e.target.value)}
                    placeholder="Summa (so‘m)"
                    className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[15px] font-mono tabular-nums"
                  />
                  <button
                    type="submit"
                    className="wa-btn wa-brand-pill w-full font-display font-bold text-[14px] flex items-center justify-center gap-2 shadow-sm hover:opacity-95"
                  >
                    <CreditCard className="h-[18px] w-[18px]" aria-hidden="true" />
                    <span>To‘lovga o‘tish</span>
                  </button>
                </form>
              </section>

              {/* Payment Orders */}
              <section className="wa-card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display font-bold text-[15px] text-[var(--wa-text-primary)]">
                    To‘lov buyurtmalari
                  </h2>
                  <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums">
                    {meData.orders.length} ta
                  </span>
                </div>
                {meData.orders.length === 0 ? (
                  <p className="text-[12px] text-[var(--wa-text-muted)] py-4 text-center">
                    Hozircha to‘lov buyurtmalari yo‘q.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {meData.orders.map((ord) => {
                      const isOpen = OPEN_PAYMENT_STATUSES.has(ord.status);
                      return (
                        <div
                          key={ord.id}
                          className="wa-subtle-surface rounded-xl p-3 flex items-center justify-between gap-2"
                        >
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="font-mono text-[12px] font-semibold text-[var(--wa-text-primary)] truncate">
                              {ord.orderCode}
                            </span>
                            <span className={`font-mono text-[11px] font-medium ${statusTextColor(ord.status)}`}>
                              {PAYMENT_STATUS_LABEL[ord.status] || ord.status}
                            </span>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className="font-mono text-[13px] font-bold tabular-nums text-[var(--wa-text-primary)]">
                              {formatUzs(ord.uniqueAmountUzs)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openPaymentView(ord, null, null)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                                  isOpen ? 'wa-indigo-pill' : 'wa-card border border-[var(--wa-border)] text-[var(--wa-text-primary)]'
                                }`}
                              >
                                {isOpen ? 'To‘lash' : 'Ko‘rish'}
                              </button>
                              {isOpen && (
                                <button
                                  type="button"
                                  disabled={paymentBusy}
                                  onClick={() => void handleCancelPayment(ord.id)}
                                  className="wa-btn-danger px-2 py-1 rounded-lg text-[11px] font-semibold"
                                >
                                  Bekor
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Ledger History */}
              <section className="wa-card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display font-bold text-[15px] text-[var(--wa-text-primary)]">
                    Hamyon tarixi (Ledger)
                  </h2>
                  <span className="font-mono text-[11px] text-[var(--wa-text-muted)]">Serverdan</span>
                </div>
                {meData.ledger.length === 0 ? (
                  <p className="text-[12px] text-[var(--wa-text-muted)] py-4 text-center">
                    Hozircha tranzaksiyalar mavjud emas.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {meData.ledger.map((tx) => (
                      <div
                        key={tx.id}
                        className="wa-subtle-surface rounded-xl p-3 flex items-center justify-between gap-2"
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-[12px] font-semibold text-[var(--wa-text-primary)] truncate">
                            {tx.reason}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--wa-text-muted)] tabular-nums">
                            {formatDateTime(tx.createdAt)}
                          </span>
                        </div>
                        <span
                          className={`font-mono text-[14px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
                            tx.amountUzs >= 0
                              ? 'text-[var(--wa-accent-soft-text)]'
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
              </section>
            </div>
          )}

          {/* TAB 5: GUARANTOR ADMINS — Exact Stitch v3 */}
          {tab === 'admins' && (
            <div className="flex flex-col gap-4 wa-page-enter wa-stagger">
              {!bootstrap?.guarantors?.length ? (
                <div className="wa-card p-6">
                  <EmptyState
                    title="Garant adminlar hali qo‘shilmagan"
                    description="Client Admin Telegram sozlamalarida garant adminlarni kiritishi mumkin."
                  />
                </div>
              ) : (
                bootstrap.guarantors.map((g, idx) => {
                  const initials =
                    g.name
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((p) => p[0]?.toUpperCase() || '')
                      .join('') || 'GA';
                  return (
                    <article key={g.id} className="wa-card p-4 flex flex-col gap-3.5">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className={`w-14 h-14 rounded-2xl flex items-center justify-center font-display font-extrabold text-[18px] shrink-0 ${
                            idx === 0 ? 'wa-brand-soft border-2 border-emerald-500/60' : 'wa-indigo-soft'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)] truncate">
                              {g.name}
                            </h2>
                            <BadgeCheck className="h-[17px] w-[17px] shrink-0 text-[var(--wa-accent)]" aria-hidden="true" />
                          </div>
                          <span
                            className={`font-mono text-[12px] truncate ${
                              idx === 0 ? 'text-[var(--wa-accent-soft-text)]' : 'text-[var(--wa-indigo-soft-text)]'
                            }`}
                          >
                            {g.telegramUsername}
                          </span>
                          <span className="text-[12px] text-[var(--wa-text-muted)]">
                            {idx === 0 ? 'Bosh garant' : 'Rasmiy garant'}
                          </span>
                        </div>
                      </div>
                      <a
                        href={g.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`wa-btn w-full font-display font-bold text-[14px] flex items-center justify-center gap-2 ${
                          idx === 0
                            ? 'wa-brand-pill'
                            : 'wa-subtle-surface border border-[var(--wa-border)] text-[var(--wa-text-primary)]'
                        }`}
                      >
                        <Send className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                        <span>Bog‘lanish</span>
                      </a>
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 6: PRICING TIERS & CALCULATOR — Exact Stitch v3 */}
          {tab === 'prices' && (
            <div className="flex flex-col gap-4 wa-page-enter wa-stagger">
              {allTiersFree && (
                <section className="wa-free-card rounded-[20px] p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="wa-free-badge flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
                      <Gift className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display text-[15px] font-extrabold text-emerald-950 dark:text-emerald-100 leading-snug">
                        Hozir barcha e’lonlar bepul!
                      </h2>
                      <p className="text-[12px] text-emerald-900/80 dark:text-emerald-100/80">
                        To‘lov oynasi ochilmaydi — e’loningiz darhol yuboriladi.
                      </p>
                    </div>
                  </div>
                  <WebAppHelpButton
                    title={WEBAPP_HELP_COPY.freeListing.title}
                    description={WEBAPP_HELP_COPY.freeListing.description}
                  />
                </section>
              )}

              <section className="wa-card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                    E’lon joylash tariflari
                  </h1>
                  {allTiersFree && <WaFreeBadge label="Bepul" />}
                </div>
                {!bootstrap?.tiers?.length ? (
                  <p className="py-4 text-[12px] text-[var(--wa-text-muted)]">
                    Tariflar jadvali hali belgilanmagan.
                  </p>
                ) : (
                  <div className="rounded-xl border border-[var(--wa-border)] overflow-hidden">
                    <div className="wa-subtle-surface px-3.5 py-2.5 grid grid-cols-3 text-[11px] font-semibold border-b border-[var(--wa-border)] text-[var(--wa-text-muted)]">
                      <span className="col-span-2">Akkaunt narxi</span>
                      <span className="text-right">To‘lov</span>
                    </div>
                    <div className="divide-y divide-[var(--wa-border)]">
                      {bootstrap.tiers.map((tier) => (
                        <div
                          key={tier.id}
                          className="px-3.5 py-3 grid grid-cols-3 items-center text-[13px] font-mono tabular-nums gap-2"
                        >
                          <span className="col-span-2 text-[var(--wa-text-primary)]">
                            {formatUzs(tier.minPriceUzs)} – {formatUzs(tier.maxPriceUzs)}
                          </span>
                          <span className="flex justify-end">
                            {isFreeFee(tier.feeUzs) ? (
                              <WaFreeBadge label="Bepul" />
                            ) : (
                              <span className="text-right font-bold text-[var(--wa-accent-soft-text)]">
                                {formatUzs(tier.feeUzs)}
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="wa-card p-4 flex flex-col gap-3.5">
                <h2 className="font-display font-bold text-[16px] text-[var(--wa-text-primary)]">
                  Tezkor kalkulyator
                </h2>
                <input
                  value={calcInputPrice}
                  onChange={(e) => setCalcInputPrice(e.target.value)}
                  placeholder="Akkaunt narxi (so‘m)"
                  className="wa-input w-full rounded-xl px-3.5 py-2.5 text-[15px] font-mono tabular-nums"
                />
                {calcResultFee !== null && isFreeFee(calcResultFee) ? (
                  <div className="wa-free-card rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="text-[12px] font-semibold text-emerald-950 dark:text-emerald-100">
                        Hisoblangan to‘lov
                      </span>
                      <span className="text-[11px] text-emerald-800/80 dark:text-emerald-200/80">
                        To‘lov oynasi ochilmaydi
                      </span>
                    </div>
                    <WaFreeBadge label="Bepul" size="md" />
                  </div>
                ) : (
                  <div className="wa-brand-soft rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="text-[12px] font-semibold">Hisoblangan to‘lov</span>
                      <span className="text-[11px] opacity-80">Bir martalik komissiya</span>
                    </div>
                    <span className="font-mono font-extrabold text-[20px] tabular-nums">
                      {calcResultFee !== null ? formatUzs(calcResultFee) : '—'}
                    </span>
                  </div>
                )}
                <p className="text-[12px] leading-relaxed text-[var(--wa-text-muted)]">
                  {allTiersFree
                    ? 'Hozir e’lon joylash mutlaqo bepul. Ma’lumotlarni kiritib darhol moderatsiyaga yuborasiz.'
                    : 'To‘lov e’lon moderatsiyaga yuborilganda balansingizdan yechiladi. Rad etilsa, mablag‘ avtomatik qaytariladi.'}
                </p>
                <button
                  type="button"
                  onClick={() => setTab('add')}
                  className={`wa-btn wa-btn-sheen w-full font-display font-bold text-[14px] flex items-center justify-center gap-2 ${
                    allTiersFree ? 'wa-free-badge' : 'wa-brand-pill'
                  }`}
                >
                  {allTiersFree ? (
                    <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
                  ) : (
                    <PlusCircle className="h-[18px] w-[18px]" aria-hidden="true" />
                  )}
                  <span>{allTiersFree ? 'Bepul e’lon berish' : 'E’lon berish'}</span>
                </button>
              </section>

              {bootstrap?.settings?.ownerContactUrl && (
                <div className="wa-card p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold text-[var(--wa-text-primary)] truncate">
                      Bot egasi bilan aloqa
                    </p>
                    <p className="text-[12px] text-[var(--wa-text-muted)] truncate">
                      {bootstrap.settings.ownerName || 'Administrator'}
                    </p>
                  </div>
                  <a
                    href={bootstrap.settings.ownerContactUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="wa-btn wa-subtle-surface border border-[var(--wa-border)] px-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--wa-text-primary)] shrink-0"
                  >
                    Bog‘lanish <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* DEDICATED STITCH v3 PAYMENT VIEW */}
          {tab === 'payment' && authStatus === 'authenticated' && (
            <PaymentExperience
              tenantName={bootstrap?.tenant?.name || bootstrap?.settings?.marketplaceTitle || ''}
              standaloneMode={standalonePaymentMode}
              theme={theme}
              onToggleTheme={toggleTheme}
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

        {/* 5-Tab Bottom Navigation with elevated center + E’lon berish button — visible on ALL widths, hidden only on add & payment */}
        {showBottomNav && (
          <MarketplaceBottomNavigation
            activeTab={tab}
            onSelect={(k) => setTab(k)}
            items={[
              { key: 'home', label: 'Bozor', Icon: Store },
              { key: 'mine', label: 'Mening', Icon: FolderOpen, badgeCount: readyToSubmitCount },
              { key: 'add', label: 'E’lon', Icon: Plus },
              { key: 'balance', label: 'Balans', Icon: Wallet },
              { key: 'admins', label: 'Garant', Icon: ShieldCheck },
            ]}
          />
        )}
      </div>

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
                  ? `Narx: ${formatUzs(selectedListing.priceUzs)}`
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
                    `Platforma: ${
                      [
                        selectedListing.googleLinked ? 'Google' : null,
                        selectedListing.gameCenterLinked ? 'Game Center' : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || 'Farqi yo‘q'
                    }`,
                    getExchangeBadgeLabel(selectedListing, 'BUY')
                      ? 'Ayirboshlash mumkin'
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
            {(() => {
              const { sellerUrl, garantUrl } = getListingContactUrls(selectedListing);
              const isBuyDetail = selectedListing.type === 'BUY';
              if (isBuyDetail) {
                return (
                  <div className="pt-3 border-t border-[var(--wa-border)] flex flex-col gap-2">
                    {sellerUrl ? (
                      <WaButton
                        variant="primary"
                        href={sellerUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          openTelegramExternalUrl(sellerUrl);
                        }}
                        className="w-full whitespace-nowrap"
                      >
                        <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
                      </WaButton>
                    ) : (
                      <WaButton
                        variant="primary"
                        onClick={() => {
                          setSelectedListing(null);
                          setTab('admins');
                        }}
                        className="w-full whitespace-nowrap"
                      >
                        <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
                      </WaButton>
                    )}
                    <WaButton
                      variant="softFull"
                      onClick={() => {
                        setSelectedListing(null);
                        setTab('add');
                      }}
                      className="w-full whitespace-nowrap"
                    >
                      <PlusCircle className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      <span className="whitespace-nowrap">E’lon berish</span>
                    </WaButton>
                    <div className="flex items-center gap-2">
                      {garantUrl ? (
                        <WaButton
                          variant="outline"
                          href={garantUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => {
                            e.preventDefault();
                            openTelegramExternalUrl(garantUrl);
                          }}
                          className="flex-1 whitespace-nowrap"
                        >
                          <span className="whitespace-nowrap">Garant bilan bog‘lanish</span>
                        </WaButton>
                      ) : (
                        <WaButton
                          variant="outline"
                          onClick={() => {
                            setSelectedListing(null);
                            setTab('admins');
                          }}
                          className="flex-1 whitespace-nowrap"
                        >
                          <span className="whitespace-nowrap">Garant bilan bog‘lanish</span>
                        </WaButton>
                      )}
                      <WebAppHelpButton
                        title={WEBAPP_HELP_COPY.buyCardActions.title}
                        description={WEBAPP_HELP_COPY.buyCardActions.description}
                      />
                    </div>
                  </div>
                );
              }
              return (
                <div className="pt-3 border-t border-[var(--wa-border)] flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    {sellerUrl ? (
                      <WaButton
                        variant="primary"
                        href={sellerUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          openTelegramExternalUrl(sellerUrl);
                        }}
                      >
                        Sotuvchiga yozish
                      </WaButton>
                    ) : (
                      <WaButton
                        variant="primary"
                        onClick={() => {
                          setSelectedListing(null);
                          setTab('admins');
                        }}
                      >
                        Sotuvchiga yozish
                      </WaButton>
                    )}

                    {garantUrl ? (
                      <WaButton
                        variant="outline"
                        href={garantUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          openTelegramExternalUrl(garantUrl);
                        }}
                      >
                        Garantga yozish
                      </WaButton>
                    ) : (
                      <WaButton
                        variant="outline"
                        onClick={() => {
                          setSelectedListing(null);
                          setTab('admins');
                        }}
                      >
                        Garantga yozish
                      </WaButton>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <WaButton
                      variant="softFull"
                      className="flex-1"
                      onClick={() => {
                        setSelectedListing(null);
                        setTab('add');
                      }}
                    >
                      <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                      E’lon berish
                    </WaButton>
                    <WebAppHelpButton
                      title={WEBAPP_HELP_COPY.cardActions.title}
                      description={WEBAPP_HELP_COPY.cardActions.description}
                    />
                  </div>
                </div>
              );
            })()}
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
        title="E’lonni tasdiqlash"
        maxWidth="max-w-md"
        onClose={() => setConfirmListing(null)}
      >
        {confirmListing && (
          <div className="space-y-3.5">
            {/* Code + Type header strip */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <WaStatusPill tone={confirmListing.type === 'BUY' ? 'buy' : 'sell'}>
                  {confirmListing.type === 'BUY' ? 'Sotib olish' : 'Sotish'}
                </WaStatusPill>
                <span className="font-mono text-[12px] font-semibold tracking-tight text-[var(--wa-text-muted)] truncate">
                  #{confirmListing.listingCode}
                </span>
              </div>
              <WebAppHelpButton
                title={
                  isFreeFee(confirmListing.feeUzs)
                    ? WEBAPP_HELP_COPY.freeListing.title
                    : 'Tasdiqlash bosqichi'
                }
                description={
                  isFreeFee(confirmListing.feeUzs)
                    ? WEBAPP_HELP_COPY.freeListing.description
                    : 'To‘lov tasdiqlangan. Ma’lumotlarni tekshirib moderatsiyaga yuboring.'
                }
              />
            </div>

            {/* Free / Paid Banner — crisp unclipped WaFreeBadge */}
            {isFreeFee(confirmListing.feeUzs) ? (
              <div className="wa-free-card rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="wa-free-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-xl">
                      <Gift className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="font-display text-[13.5px] font-bold text-emerald-950 dark:text-emerald-100 truncate">
                      Bepul e’lon
                    </span>
                  </div>
                  <WaFreeBadge label="Bepul" />
                </div>
                <p className="text-[12px] leading-relaxed text-emerald-900/90 dark:text-emerald-100/85">
                  To‘lov talab qilinmaydi — ma’lumotlarni tekshirib, darhol moderatsiyaga yuboring.
                </p>
              </div>
            ) : (
              <div className="wa-brand-soft rounded-2xl border border-emerald-500/25 p-3.5 flex items-start gap-2.5 text-[12px] leading-relaxed">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  To‘lov tasdiqlandi! Ma’lumotlarni tekshirib, e’loningizni moderatsiyaga yuboring.
                </span>
              </div>
            )}

            {/* Cover + Gallery Thumbnails (SELL only) */}
            {confirmListing.type !== 'BUY' && confirmListing.images?.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {confirmListing.images.slice(0, 6).map((imgUrl, idx) => (
                  <button
                    key={`${confirmListing.id}-preview-${idx}`}
                    type="button"
                    onClick={() => setConfirmLightboxIdx(idx)}
                    aria-label={`${idx + 1}-rasmni katta ko‘rish`}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-[var(--wa-border)] bg-[var(--wa-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <ImageWithFallback
                      src={imgUrl}
                      alt={confirmListing.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    {idx === 0 && (
                      <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-950/75 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-white backdrop-blur-sm">
                        Asosiy
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Clean Token-Aligned Summary Card */}
            <div className="wa-subtle-surface rounded-2xl border border-[var(--wa-border)] p-3.5 space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--wa-text-muted)]">Tur</span>
                <span className="font-semibold text-[var(--wa-text-primary)]">
                  {confirmListing.type === 'BUY' ? 'Akkaunt sotib olish' : 'Akkaunt sotish'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--wa-text-muted)]">
                  {confirmListing.type === 'BUY' ? 'Budjet' : 'Narx'}
                </span>
                <span className="font-mono text-[13.5px] font-bold tabular-nums text-[var(--wa-accent-soft-text)]">
                  {confirmListing.exchangeOnly ? 'Faqat obmen' : formatUzs(confirmListing.priceUzs)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--wa-text-muted)]">Xizmat haqi</span>
                {isFreeFee(confirmListing.feeUzs) ? (
                  <span className="font-mono text-[12.5px] font-bold text-[var(--wa-accent-soft-text)]">
                    Bepul (0 so‘m)
                  </span>
                ) : (
                  <span className="font-mono font-semibold tabular-nums text-[var(--wa-text-primary)]">
                    {formatUzs(confirmListing.feeUzs)}
                  </span>
                )}
              </div>
              {confirmListing.teamStrength && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[var(--wa-text-muted)]">Tarkib kuchi (OVR)</span>
                  <span className="font-mono font-bold tabular-nums text-[var(--wa-text-primary)]">
                    {confirmListing.teamStrength}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                {confirmListing.googleLinked && (
                  <WaChip tone="emerald">
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    Google
                  </WaChip>
                )}
                {confirmListing.gameCenterLinked && (
                  <WaChip tone="emerald">
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    Game Center
                  </WaChip>
                )}
                {(() => {
                  const confirmExchangeLabel = getExchangeBadgeLabel(confirmListing, confirmListing.type);
                  if (!confirmExchangeLabel) return null;
                  return (
                    <WaChip tone="indigo">
                      <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {confirmExchangeLabel}
                    </WaChip>
                  );
                })()}
              </div>

              {confirmListing.description && (
                <p className="pt-2.5 border-t border-[var(--wa-border)] text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--wa-text-secondary)]">
                  {confirmListing.description}
                </p>
              )}
            </div>

            {/* Clean Single-Line Action Buttons */}
            <div className="space-y-2 pt-0.5">
              <WaButton
                fullWidth
                variant="primary"
                disabled={confirmSubmitting}
                onClick={() => void handleConfirmSubmitListing(confirmListing.id)}
                className={`min-h-[48px] text-[14px] font-bold whitespace-nowrap ${
                  isFreeFee(confirmListing.feeUzs) ? 'wa-free-badge border-transparent' : ''
                }`}
              >
                {confirmSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : isFreeFee(confirmListing.feeUzs) ? (
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isFreeFee(confirmListing.feeUzs) ? 'Bepul joylashtirish' : 'Tasdiqlab yuborish'}
                </span>
              </WaButton>

              <p className="text-center text-[11px] text-[var(--wa-text-muted)]">
                Tasdiqlagach e’loningiz moderatsiyaga yuboriladi.
              </p>

              <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                <WaButton
                  variant="outline"
                  disabled={confirmSubmitting}
                  onClick={() => {
                    const target = confirmListing;
                    setConfirmListing(null);
                    openEditListing(target);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Tahrirlash</span>
                </WaButton>
                <WaButton
                  variant="danger"
                  disabled={confirmSubmitting}
                  onClick={() => {
                    const target = confirmListing;
                    setConfirmListing(null);
                    void handleCancelListing(target);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Bekor qilish</span>
                </WaButton>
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
