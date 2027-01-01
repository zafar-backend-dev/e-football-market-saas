import { Sparkles } from 'lucide-react';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';

export interface WaCardProps {
  children: ReactNode;
  interactive?: boolean;
  className?: string;
}

/**
 * WaCard — Telegram Mini App uchun yagona asosiy karta komponenti.
 * Radius: 24px (--wa-radius-card), Light/Dark mint-tinted tokenli yuza va soya.
 */
export function WaCard({ children, interactive = false, className = '' }: WaCardProps) {
  return (
    <article
      className={`wa-card overflow-hidden ${interactive ? 'wa-card-press' : ''} ${className}`}
    >
      {children}
    </article>
  );
}

export type WaButtonVariant = 'primary' | 'outline' | 'softFull' | 'indigo' | 'danger';

const WA_BUTTON_VARIANT_CLASS: Record<WaButtonVariant, string> = {
  primary: 'wa-btn-primary',
  outline: 'wa-btn-outline',
  softFull: 'wa-btn-soft-full',
  indigo: 'wa-indigo-pill border border-transparent',
  danger: 'wa-btn-danger',
};

interface WaButtonBaseProps {
  variant?: WaButtonVariant;
  fullWidth?: boolean;
  children: ReactNode;
  className?: string;
}

type WaButtonAsButton = WaButtonBaseProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> & {
    href?: undefined;
  };

type WaButtonAsLink = WaButtonBaseProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children'> & {
    href: string;
  };

export type WaButtonProps = WaButtonAsButton | WaButtonAsLink;

/**
 * WaButton — Kamida 44px (46px) balandlik, yagona 12px radius va bosilganda
 * yorug‘lik (sheen) effekti bilan. <button> yoki xavfsiz <a> sifatida ishlaydi.
 */
export function WaButton(props: WaButtonProps) {
  const {
    variant = 'primary',
    fullWidth = false,
    children,
    className = '',
    ...rest
  } = props;

  const baseClass = `wa-btn wa-btn-sheen min-h-[46px] rounded-[16px] px-3 py-2.5 inline-flex items-center justify-center gap-1.5 text-[13.5px] font-semibold leading-tight text-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wa-accent)] disabled:opacity-60 ${
    WA_BUTTON_VARIANT_CLASS[variant]
  } ${fullWidth ? 'w-full' : ''} ${className}`;

  if ('href' in rest && typeof rest.href === 'string') {
    const anchorProps = rest as AnchorHTMLAttributes<HTMLAnchorElement>;
    return (
      <a {...anchorProps} className={baseClass}>
        {children}
      </a>
    );
  }

  const buttonProps = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button type={buttonProps.type || 'button'} {...buttonProps} className={baseClass}>
      {children}
    </button>
  );
}

export type WaChipTone = 'default' | 'emerald' | 'indigo' | 'muted';

interface WaChipProps {
  children: ReactNode;
  tone?: WaChipTone;
  className?: string;
}

const WA_CHIP_TONE_CLASS: Record<WaChipTone, string> = {
  default: 'wa-subtle-surface border text-[var(--wa-text-primary)]',
  emerald: 'wa-brand-soft border border-emerald-500/20',
  indigo: 'wa-indigo-soft border border-indigo-500/20',
  muted: 'wa-subtle-surface border text-[var(--wa-text-muted)]',
};

/**
 * WaChip — Xususiyat belgilari uchun ixcham chip (Google, Game Center, Obmen mumkin).
 */
export function WaChip({ children, tone = 'default', className = '' }: WaChipProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none whitespace-nowrap ${WA_CHIP_TONE_CLASS[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export type WaStatusTone = 'sell' | 'buy' | 'active' | 'pending' | 'waiting' | 'ready' | 'closed' | 'danger';

interface WaStatusPillProps {
  children: ReactNode;
  tone: WaStatusTone;
  pulse?: boolean;
  className?: string;
}

const WA_STATUS_TONE_CLASS: Record<WaStatusTone, string> = {
  sell: 'wa-type-sell',
  buy: 'wa-type-buy',
  active: 'wa-status-active',
  pending: 'wa-status-pending',
  waiting: 'wa-status-waiting',
  ready: 'wa-status-ready',
  closed: 'wa-status-closed',
  danger: 'wa-status-danger',
};

/**
 * WaStatusPill — Yuqori kontrastli tur va holat yorlig‘i (Sotish, Sotib olish, Faol, Tekshiruvda...).
 */
export function WaStatusPill({
  children,
  tone,
  pulse = false,
  className = '',
}: WaStatusPillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none whitespace-nowrap shadow-xs ${
        WA_STATUS_TONE_CLASS[tone]
      } ${pulse ? 'wa-status-pulse' : ''} ${className}`}
    >
      {children}
    </span>
  );
}

export interface WaFreeBadgeProps {
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * WaFreeBadge — E’lon joylash narxi 0 so‘m (bepul) bo‘lganda yaltiroq «Bepul» yorlig‘i.
 */
export function WaFreeBadge({ label = 'Bepul', size = 'sm', className = '' }: WaFreeBadgeProps) {
  const sizeClass =
    size === 'md'
      ? 'px-3 py-1.5 text-[12px] gap-1.5'
      : 'px-2.5 py-1 text-[10.5px] gap-1';
  const iconClass = size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3';
  return (
    <span
      className={`wa-free-badge inline-flex shrink-0 flex-none min-w-fit items-center rounded-full font-display font-extrabold uppercase tracking-wider leading-none whitespace-nowrap ${sizeClass} ${className}`}
    >
      <Sparkles className={`${iconClass} shrink-0`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
