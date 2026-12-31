import {
  getTenantHamyonConfig,
  getTenantHamyonStatusSummary,
  HamyonApiClient,
  type HamyonFetchFn,
  type HamyonTestResult,
  type TenantHamyonStatusSummary,
} from './hamyon-engine.ts';

// Per-tenant compatibility facade over HamyonApiClient / getTenantHamyonConfig.
// Global Hamyon API configuration is permanently disabled — ZERO global fallback.

export type HamyonStatus = Omit<TenantHamyonStatusSummary, 'configStatus' | 'cardConfigured' | 'cardHolderSet'> & {
  configStatus?: TenantHamyonStatusSummary['configStatus'];
  cardConfigured?: boolean;
  cardHolderSet?: boolean;
};

export interface HamyonVerifyResult {
  verified: boolean;
  status: 'PAID' | 'PENDING' | 'WAITING' | 'CANCELLED' | 'RECONCILIATION_REQUIRED' | 'FAILED';
  providerTxId?: string;
  message: string;
}

export type { HamyonTestResult };
export type PaymentFetchFn = HamyonFetchFn;

/**
 * Global Hamyon API is disabled. Always returns honest GLOBAL_DISABLED status.
 * Use getTenantHamyonStatus(tenantId) for per-tenant status.
 */
export function getHamyonConfigStatus(): HamyonStatus {
  return {
    configured: false,
    enabled: false,
    configStatus: 'DISABLED',
    endpointHost: null,
    mode: 'DISABLED',
    connectionStatus: 'GLOBAL_DISABLED',
    lastVerifiedAt: null,
    lastError: 'Global Hamyon API faolsizlantirilgan. Har bir tenant alohida sozlanadi.',
    cardConfigured: false,
    cardHolderSet: false,
  };
}

export async function getTenantHamyonStatus(tenantId: number): Promise<TenantHamyonStatusSummary> {
  return getTenantHamyonStatusSummary(tenantId);
}

export async function verifyPaymentWithHamyon(
  params: {
    tenantId: number;
    providerPaymentId?: string | null;
    expectedAmountUzs: number;
  },
  fetchImpl?: PaymentFetchFn,
): Promise<HamyonVerifyResult> {
  const cfg = await getTenantHamyonConfig(params.tenantId);
  if (cfg.configStatus !== 'CONFIGURED') {
    return {
      verified: false,
      status: 'RECONCILIATION_REQUIRED',
      message:
        cfg.configError ||
        (cfg.configStatus === 'DISABLED'
          ? 'Ushbu tenant uchun Hamyon API faolsizlantirilgan.'
          : 'Ushbu tenant uchun Hamyon API hali sozlanmagan.'),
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
  params: {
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
      baseUrl: params?.baseUrl,
      shopId: params?.shopId ?? params?.merchantId,
      shopKey: params?.shopKey ?? params?.apiKey,
    },
    fetchImpl,
  );
}
