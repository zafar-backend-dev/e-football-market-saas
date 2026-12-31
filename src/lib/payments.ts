import { getRuntimeConfig } from './config-store.ts';
import {
  HamyonApiClient,
  type HamyonFetchFn,
  type HamyonTestResult,
} from './hamyon-engine.ts';

// Thin compatibility facade over HamyonApiClient / DB-driven runtime snapshot.
// Zero hardcoded credentials or non-Hamyon providers.

export interface HamyonStatus {
  configured: boolean;
  enabled: boolean;
  endpointHost: string | null;
  mode: 'LIVE' | 'DISABLED' | 'AWAITING_CONFIG';
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

export interface HamyonVerifyResult {
  verified: boolean;
  status: 'PAID' | 'PENDING' | 'WAITING' | 'CANCELLED' | 'RECONCILIATION_REQUIRED' | 'FAILED';
  providerTxId?: string;
  message: string;
}

export type { HamyonTestResult };
export type PaymentFetchFn = HamyonFetchFn;

export function getHamyonConfigStatus(): HamyonStatus {
  const cfg = getRuntimeConfig().hamyon;
  let host: string | null = null;
  if (cfg.baseUrl) {
    try {
      const parsed = new URL(cfg.baseUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        host = parsed.host;
      }
    } catch {
      host = null;
    }
  }

  const hasCredentials = Boolean(host && cfg.shopId && cfg.shopKey);
  const mode: HamyonStatus['mode'] = !hasCredentials
    ? 'AWAITING_CONFIG'
    : cfg.isEnabled
      ? 'LIVE'
      : 'DISABLED';

  return {
    configured: hasCredentials,
    enabled: hasCredentials && cfg.isEnabled,
    endpointHost: host,
    mode,
    connectionStatus: cfg.connectionStatus,
    lastVerifiedAt: cfg.lastVerifiedAt ? cfg.lastVerifiedAt.toISOString() : null,
    lastError: cfg.lastError,
  };
}

export async function verifyPaymentWithHamyon(
  params: {
    providerPaymentId?: string | null;
    expectedAmountUzs: number;
  },
  fetchImpl?: PaymentFetchFn,
): Promise<HamyonVerifyResult> {
  const cfg = getRuntimeConfig().hamyon;
  if (!cfg.baseUrl || !cfg.shopId || !cfg.shopKey || !cfg.isEnabled) {
    return {
      verified: false,
      status: 'RECONCILIATION_REQUIRED',
      message:
        !cfg.isEnabled && cfg.baseUrl && cfg.shopId && cfg.shopKey
          ? 'Hamyon API integratsiyasi vaqtincha o‘chirilgan.'
          : 'Hamyon API (shop_id / shop_key / base_url) hali sozlanmagan.',
    };
  }
  if (!params.providerPaymentId) {
    return {
      verified: false,
      status: 'PENDING',
      message: 'To‘lov payment_id hali biriktirilmagan.',
    };
  }
  const res = await HamyonApiClient.getPaymentStatus(
    { baseUrl: cfg.baseUrl, paymentId: params.providerPaymentId },
    fetchImpl,
  );
  if (!res.ok) {
    return {
      verified: false,
      status: 'PENDING',
      message: res.error || 'Hamyon API status javob bermadi.',
    };
  }
  if (res.status === 'paid' && res.amount === params.expectedAmountUzs) {
    return {
      verified: true,
      status: 'PAID',
      providerTxId: res.paymentId,
      message: 'To‘lov Hamyon API orqali tasdiqlandi.',
    };
  }
  if (res.status === 'cancel') {
    return {
      verified: false,
      status: 'CANCELLED',
      message: 'To‘lov Hamyon API tomonidan bekor qilingan.',
    };
  }
  return {
    verified: false,
    status: 'PENDING',
    message: 'To‘lov hali kutilmoqda.',
  };
}

export async function testHamyonConnection(
  override?: {
    baseUrl?: string;
    apiKey?: string;
    merchantId?: string;
    shopId?: string;
    shopKey?: string;
  },
  fetchImpl?: PaymentFetchFn,
): Promise<HamyonTestResult> {
  return HamyonApiClient.testConnection(
    {
      baseUrl: override?.baseUrl,
      shopId: override?.shopId ?? override?.merchantId,
      shopKey: override?.shopKey ?? override?.apiKey,
    },
    fetchImpl,
  );
}
