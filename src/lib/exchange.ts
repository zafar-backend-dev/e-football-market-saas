/**
 * Canonical Exchange ("Obmen") state model, validation, and transition helpers.
 * Shared across WebApp frontend, Backend routes, and Client Admin to guarantee
 * identical invariants from UI -> API -> PostgreSQL -> Marketplace filters.
 *
 * Canonical DB columns in `listings`:
 *   - `exchangeAllowed` (`exchange_allowed` boolean)
 *   - `exchangeOnly` (`exchange_only` boolean)
 *
 * Invariants:
 *   1. `exchangeOnly === true`  => `exchangeAllowed === true`
 *   2. `exchangeAllowed === false` => `exchangeOnly === false`
 *   3. `type === 'BUY'` => `exchangeOnly === false`
 */

export interface ExchangeState {
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
}

export type ListingKind = 'SELL' | 'BUY' | string;

export function parseBooleanField(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return undefined;
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'on' || clean === 'yes') return true;
    if (clean === 'false' || clean === '0' || clean === 'off' || clean === 'no' || clean === '') return false;
  }
  return undefined;
}

/**
 * Normalizes exchange state for safe reads, display, and legacy database rows.
 */
export function normalizeExchangeState(
  input: Partial<ExchangeState>,
  type: ListingKind = 'SELL',
): ExchangeState {
  const isBuy = String(type).toUpperCase() === 'BUY';
  if (isBuy) {
    return {
      exchangeAllowed: Boolean(input.exchangeAllowed || input.exchangeOnly),
      exchangeOnly: false,
    };
  }
  const exchangeOnly = Boolean(input.exchangeOnly);
  const exchangeAllowed = exchangeOnly ? true : Boolean(input.exchangeAllowed);
  return { exchangeAllowed, exchangeOnly };
}

/**
 * Strict server-side validation for incoming create/update payloads.
 * Rejects contradictory combinations instead of silently persisting broken states.
 */
export function validateExchangeInput(
  input: ExchangeState,
  type: ListingKind = 'SELL',
): { ok: true; value: ExchangeState } | { ok: false; error: string } {
  const isBuy = String(type).toUpperCase() === 'BUY';

  if (isBuy && input.exchangeOnly) {
    return {
      ok: false,
      error: 'Sotib olish e’lonida «Faqat obmen» rejimini tanlab bo‘lmaydi.',
    };
  }

  if (input.exchangeOnly && !input.exchangeAllowed) {
    return {
      ok: false,
      error: '«Faqat obmen» yoqilganda «Obmen mumkin» ham faol bo‘lishi shart.',
    };
  }

  return {
    ok: true,
    value: {
      exchangeAllowed: Boolean(input.exchangeAllowed),
      exchangeOnly: isBuy ? false : Boolean(input.exchangeOnly),
    },
  };
}

/**
 * Transition helper when toggling "Obmen mumkin" in a form.
 * Turning it off automatically turns off "Faqat obmen".
 */
export function toggleExchangeAllowed(prev: ExchangeState, type: ListingKind = 'SELL'): ExchangeState {
  const isBuy = String(type).toUpperCase() === 'BUY';
  const nextAllowed = !prev.exchangeAllowed;
  return {
    exchangeAllowed: nextAllowed,
    exchangeOnly: isBuy ? false : nextAllowed ? prev.exchangeOnly : false,
  };
}

/**
 * Transition helper when toggling "Faqat obmen" in a form.
 * Turning it on automatically enables "Obmen mumkin".
 */
export function toggleExchangeOnly(prev: ExchangeState, type: ListingKind = 'SELL'): ExchangeState {
  if (String(type).toUpperCase() === 'BUY') {
    return { exchangeAllowed: prev.exchangeAllowed, exchangeOnly: false };
  }
  const nextOnly = !prev.exchangeOnly;
  return {
    exchangeOnly: nextOnly,
    exchangeAllowed: nextOnly ? true : prev.exchangeAllowed,
  };
}

/**
 * True if a listing accepts any form of exchange (either allowed or exchange-only).
 */
export function isExchangeEnabled(state: Partial<ExchangeState>): boolean {
  return Boolean(state.exchangeAllowed || state.exchangeOnly);
}

/**
 * Returns the canonical badge label for listing cards & detail views, or null when exchange is off.
 */
export function getExchangeBadgeLabel(
  state: Partial<ExchangeState>,
  type: ListingKind = 'SELL',
): 'Faqat obmen' | 'Obmen mumkin' | null {
  const normalized = normalizeExchangeState(state, type);
  if (normalized.exchangeOnly) return 'Faqat obmen';
  if (normalized.exchangeAllowed) return 'Obmen mumkin';
  return null;
}
