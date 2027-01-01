import {
  Camera,
  Check,
  Gamepad2,
  MessageCircle,
  Plus,
  Repeat,
  Search,
  ShieldCheck,
  ShoppingBag,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ImageWithFallback } from '../ui.tsx';
import { getExchangeBadgeLabel } from '../../lib/exchange.ts';
import { formatUzs } from '../../lib/format.ts';
import { getListingTypeToken, WEBAPP_HELP_COPY } from './webapp-tokens.ts';
import { WebAppHelpButton } from './WebAppHelpButton.tsx';
import { WaButton, WaCard, WaChip, WaStatusPill } from './wa-primitives.tsx';

export type MarketplaceTabKey = 'home' | 'add' | 'mine' | 'balance' | 'admins' | 'prices' | 'payment';
export type MarketplaceFilterType = 'ALL' | 'SELL' | 'BUY';

export interface MarketplaceCardListing {
  id: number;
  listingCode: string;
  type: 'SELL' | 'BUY' | string;
  title: string;
  priceUzs: number;
  exchangeAllowed: boolean;
  exchangeOnly: boolean;
  googleLinked: boolean;
  gameCenterLinked: boolean;
  teamStrength?: number | null;
  description: string;
  ownerUsername?: string | null;
  status: string;
  createdAt: string;
  images: string[];
}

interface MarketplaceSearchProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}

export function MarketplaceSearch({
  value,
  onChange,
  placeholder = 'O‘yinchi ID yoki kod...',
}: MarketplaceSearchProps) {
  return (
    <div className="relative flex-1 min-w-0 flex items-center">
      <Search
        className="pointer-events-none h-[18px] w-[18px] text-[var(--wa-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="E’lon qidirish"
        className="wa-search-input h-11 w-full rounded-xl pl-10 pr-10 text-[14px]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Qidiruvni tozalash"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--wa-text-muted)] transition-colors hover:bg-slate-200/70 hover:text-[var(--wa-text-primary)] dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

interface MarketplaceCategoryFilterProps {
  filterType: MarketplaceFilterType;
  onlyExchange: boolean;
  onSelectFilterType: (next: MarketplaceFilterType) => void;
  onToggleExchange: () => void;
}

export function MarketplaceCategoryFilter({
  filterType,
  onlyExchange,
  onSelectFilterType,
  onToggleExchange,
}: MarketplaceCategoryFilterProps) {
  const isAllActive = filterType === 'ALL' && !onlyExchange;

  return (
    <div className="wa-scroll-fade-x">
      <div
        role="group"
        aria-label="Kategoriyalar bo‘yicha filtrlash"
        className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 pr-5"
      >
        <button
          type="button"
          aria-pressed={isAllActive}
          onClick={() => {
            onSelectFilterType('ALL');
            if (onlyExchange) onToggleExchange();
          }}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            isAllActive ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Barchasi
        </button>

        <button
          type="button"
          aria-pressed={filterType === 'SELL'}
          onClick={() => onSelectFilterType(filterType === 'SELL' ? 'ALL' : 'SELL')}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            filterType === 'SELL' ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Sotish
        </button>

        <button
          type="button"
          aria-pressed={filterType === 'BUY'}
          onClick={() => onSelectFilterType(filterType === 'BUY' ? 'ALL' : 'BUY')}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/45 ${
            filterType === 'BUY' ? 'wa-chip-buy-active shadow-xs' : 'wa-chip'
          }`}
        >
          Sotib olish
        </button>

        <button
          type="button"
          aria-pressed={onlyExchange}
          onClick={onToggleExchange}
          className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 ${
            onlyExchange ? 'wa-chip-active shadow-xs' : 'wa-chip'
          }`}
        >
          Obmen
        </button>
      </div>
    </div>
  );
}

/**
 * Stitch v3 Shimmer Skeleton card for Bozor feed loading states.
 */
export function MarketplaceCardSkeleton() {
  return (
    <WaCard className="p-4 flex flex-col gap-3" aria-hidden="true">
      <div className="w-full aspect-[16/10] rounded-[14px] wa-skeleton" />
      <div className="flex items-center justify-between gap-2">
        <div className="h-5 w-20 rounded-full wa-skeleton" />
        <div className="h-4 w-24 rounded-md wa-skeleton" />
      </div>
      <div className="h-5 w-3/4 rounded-lg wa-skeleton" />
      <div className="h-6 w-2/5 rounded-lg wa-skeleton" />
      <div className="grid grid-cols-2 gap-2 pt-2">
        <div className="h-[46px] rounded-[12px] wa-skeleton" />
        <div className="h-[46px] rounded-[12px] wa-skeleton" />
      </div>
      <div className="h-[46px] w-full rounded-[12px] wa-skeleton" />
    </WaCard>
  );
}

interface MarketplaceListingCardProps {
  item: MarketplaceCardListing;
  sellerUrl: string;
  garantUrl: string;
  onClick: (item: MarketplaceCardListing) => void;
  onOpenExternal: (url: string) => void;
  onContactGarantFallback: () => void;
  onCreateListing: () => void;
}

/**
 * Telegram Mini App mobil e’lon kartasi (360×800+, Light & Dark):
 * 1) Cover rasm 16:10 (yoki rasm yo‘q bo‘lsa toza placeholder — uploader YO‘Q)
 * 2) Tur belgisi (Sotish / Sotib olish) va e’lon kodi + «?»
 * 3) Sarlavha, narx (monospace), belgilar (Google, Game Center, Obmen mumkin) + «?»
 * 4) Pastki qism:
 *    - Sotish kartasida 3 ta majburiy tugma: «Sotuvchiga yozish», «Garantga yozish», «E’lon berish»
 *    - Sotib olish kartasida 2 ta to‘liq kenglikdagi tugma: «Sotib oluvchiga yozish», «Garant bilan bog‘lanish»
 *      («Yangi e’lon berish» Bozor hero qismida joylashadi)
 */
export function MarketplaceListingCard({
  item,
  sellerUrl,
  garantUrl,
  onClick,
  onOpenExternal,
  onContactGarantFallback,
  onCreateListing,
}: MarketplaceListingCardProps) {
  const typeMeta = getListingTypeToken(item.type);
  const isBuy = typeMeta.isBuy;
  const hasImages = !isBuy && item.images.length > 0;
  const displayTitle = isBuy ? item.description || item.title : item.title;
  const exchangeBadge = getExchangeBadgeLabel(item, item.type);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    e.stopPropagation();
    if (!url) {
      e.preventDefault();
      onContactGarantFallback();
      return;
    }
    e.preventDefault();
    onOpenExternal(url);
  };

  return (
    <WaCard className="p-3.5 flex flex-col gap-3">
      {/* 1. Cover rasm 16:10 (rasm yo‘q bo‘lsa toza placeholder — dashed yuklash zonasi YO‘Q) */}
      <button
        type="button"
        onClick={() => onClick(item)}
        aria-label={`${displayTitle} tafsilotini ochish`}
        className={`wa-card-press relative aspect-[16/10] w-full overflow-hidden rounded-[14px] shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${typeMeta.placeholderClass}`}
      >
        {hasImages ? (
          <ImageWithFallback
            src={item.images[0]!}
            alt={item.title}
            className="wa-cover-img h-full w-full object-cover"
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 px-4 text-center">
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                isBuy ? 'wa-placeholder-buy-icon' : 'wa-placeholder-sell-icon'
              }`}
            >
              {isBuy ? (
                <ShoppingBag className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Gamepad2 className="h-6 w-6" aria-hidden="true" />
              )}
            </span>
            <span
              className={`text-[12px] font-semibold ${
                isBuy ? 'wa-placeholder-buy-text' : 'wa-placeholder-sell-text'
              }`}
            >
              {isBuy ? 'Rasm mavjud emas' : 'Rasm yuklanmagan'}
            </span>
          </div>
        )}

        {/* Bottom-right OVR & photo count overlay */}
        {(item.teamStrength || (!isBuy && item.images.length > 0)) && (
          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
            {item.teamStrength ? (
              <span className="rounded-full bg-[#05080f]/75 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-white">
                {item.teamStrength} OVR
              </span>
            ) : null}
            {!isBuy && item.images.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#05080f]/75 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-white">
                <Camera className="h-3 w-3 text-white/90" aria-hidden="true" />
                1 / {item.images.length}
              </span>
            )}
          </div>
        )}
      </button>

      {/* 2. Tur belgisi (Sotish / Sotib olish) va e’lon kodi + sibling «?» */}
      <div className="flex items-center justify-between gap-2">
        <WaStatusPill tone={isBuy ? 'buy' : 'sell'}>
          {isBuy ? (
            <ShoppingBag className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
          ) : (
            <Gamepad2 className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
          )}
          {typeMeta.label}
        </WaStatusPill>

        <div className="flex items-center gap-1.5 min-w-0">
          <span className="rounded-lg wa-subtle-surface border px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-[var(--wa-text-secondary)] truncate">
            {item.listingCode}
          </span>
          <WebAppHelpButton
            title={WEBAPP_HELP_COPY.cardTypeCode.title}
            description={WEBAPP_HELP_COPY.cardTypeCode.description}
          />
        </div>
      </div>

      {/* 3. Sarlavha, narx (monospace) va belgilar (Google, Game Center, Obmen mumkin) */}
      <div className="flex flex-col gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onClick(item)}
          className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/45 rounded-lg"
        >
          <h3 className="font-display text-[16px] font-bold leading-snug text-[var(--wa-text-primary)] line-clamp-2">
            {displayTitle}
          </h3>
          <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
            {isBuy && (
              <span className="text-[12px] font-medium text-[var(--wa-text-muted)]">Narx:</span>
            )}
            <span
              className={`font-mono text-[20px] font-bold tracking-tight tabular-nums ${
                isBuy ? 'text-[var(--wa-indigo-soft-text)]' : 'text-[var(--wa-accent-soft-text)]'
              }`}
            >
              {!isBuy && item.exchangeOnly ? 'Faqat obmen' : formatUzs(item.priceUzs)}
            </span>
          </div>
        </button>

        {isBuy ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--wa-text-muted)]">
              Platforma
            </span>
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <WaChip tone={item.googleLinked ? 'indigo' : 'muted'}>
                  {item.googleLinked && <Check className="h-[12px] w-[12px]" aria-hidden="true" />}
                  {item.googleLinked ? 'Google' : 'Google yo‘q'}
                </WaChip>
                <WaChip tone={item.gameCenterLinked ? 'indigo' : 'muted'}>
                  {item.gameCenterLinked && <Check className="h-[12px] w-[12px]" aria-hidden="true" />}
                  {item.gameCenterLinked ? 'Game Center' : 'GC yo‘q'}
                </WaChip>
                {exchangeBadge && (
                  <WaChip tone="emerald">
                    <Repeat className="h-[12px] w-[12px]" aria-hidden="true" />
                    Ayirboshlash mumkin
                  </WaChip>
                )}
              </div>
              <WebAppHelpButton
                title={WEBAPP_HELP_COPY.cardAttributes.title}
                description={WEBAPP_HELP_COPY.cardAttributes.description}
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <WaChip tone={item.googleLinked ? 'default' : 'muted'}>
                {item.googleLinked && <Check className="h-[12px] w-[12px]" aria-hidden="true" />}
                {item.googleLinked ? 'Google' : 'Google yo‘q'}
              </WaChip>
              <WaChip tone={item.gameCenterLinked ? 'default' : 'muted'}>
                {item.gameCenterLinked && <Check className="h-[12px] w-[12px]" aria-hidden="true" />}
                {item.gameCenterLinked ? 'Game Center' : 'GC yo‘q'}
              </WaChip>
              {exchangeBadge && (
                <WaChip tone="emerald">
                  <Repeat className="h-[12px] w-[12px]" aria-hidden="true" />
                  {exchangeBadge}
                </WaChip>
              )}
            </div>
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.cardAttributes.title}
              description={WEBAPP_HELP_COPY.cardAttributes.description}
            />
          </div>
        )}
      </div>

      {/* 4. Pastki qism: Sotib olish kartasida 2 ta keng bir qatorli tugma; Sotish kartasida 3 ta tugma */}
      {isBuy ? (
        <div className="pt-2.5 border-t border-[var(--wa-border)] flex flex-col gap-2">
          {sellerUrl ? (
            <WaButton
              variant="primary"
              href={sellerUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => handleLinkClick(e, sellerUrl)}
              className="w-full min-w-0 whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
            </WaButton>
          ) : (
            <WaButton
              variant="primary"
              onClick={() => onClick(item)}
              className="w-full min-w-0 whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Sotib oluvchiga yozish</span>
            </WaButton>
          )}

          <div className="flex items-center gap-2">
            {garantUrl ? (
              <WaButton
                variant="outline"
                href={garantUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => handleLinkClick(e, garantUrl)}
                className="flex-1 min-w-0 whitespace-nowrap"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Garant bilan bog‘lanish</span>
              </WaButton>
            ) : (
              <WaButton
                variant="outline"
                onClick={onContactGarantFallback}
                className="flex-1 min-w-0 whitespace-nowrap"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Garant bilan bog‘lanish</span>
              </WaButton>
            )}
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.buyCardActions.title}
              description={WEBAPP_HELP_COPY.buyCardActions.description}
            />
          </div>
        </div>
      ) : (
        <div className="pt-2.5 border-t border-[var(--wa-border)] flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            {sellerUrl ? (
              <WaButton
                variant="primary"
                href={sellerUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => handleLinkClick(e, sellerUrl)}
                className="w-full min-w-0"
              >
                <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Sotuvchiga yozish</span>
              </WaButton>
            ) : (
              <WaButton
                variant="primary"
                onClick={() => onClick(item)}
                className="w-full min-w-0"
              >
                <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Sotuvchiga yozish</span>
              </WaButton>
            )}

            {garantUrl ? (
              <WaButton
                variant="outline"
                href={garantUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => handleLinkClick(e, garantUrl)}
                className="w-full min-w-0"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Garantga yozish</span>
              </WaButton>
            ) : (
              <WaButton
                variant="outline"
                onClick={onContactGarantFallback}
                className="w-full min-w-0"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Garantga yozish</span>
              </WaButton>
            )}
          </div>

          <div className="flex items-center gap-2">
            <WaButton
              variant="softFull"
              onClick={onCreateListing}
              className="flex-1 min-w-0"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>E’lon berish</span>
            </WaButton>
            <WebAppHelpButton
              title={WEBAPP_HELP_COPY.cardActions.title}
              description={WEBAPP_HELP_COPY.cardActions.description}
            />
          </div>
        </div>
      )}
    </WaCard>
  );
}

export interface BottomNavItem {
  key: Exclude<MarketplaceTabKey, 'payment'>;
  label: string;
  Icon: LucideIcon;
  badgeCount?: number;
}

interface MarketplaceBottomNavigationProps {
  items: BottomNavItem[];
  activeTab: MarketplaceTabKey;
  onSelect: (tab: Exclude<MarketplaceTabKey, 'payment'>) => void;
}

export function MarketplaceBottomNavigation({
  items,
  activeTab,
  onSelect,
}: MarketplaceBottomNavigationProps) {
  const gridColsClass = items.length === 4 ? 'grid-cols-4' : items.length === 5 ? 'grid-cols-5' : 'grid-cols-6';

  return (
    <nav
      aria-label="Asosiy navigatsiya"
      className="wa-glass fixed bottom-0 inset-x-0 z-30 border-t border-[var(--wa-border)] pb-[max(env(safe-area-inset-bottom,0px),var(--tg-safe-area-inset-bottom,0px))]"
    >
      <div className={`max-w-md mx-auto grid ${gridColsClass} h-16 items-center px-2`}>
        {items.map(({ key, label, Icon, badgeCount }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(key)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/45 ${
                active
                  ? 'wa-brand-soft font-semibold'
                  : 'text-[var(--wa-text-muted)] font-medium hover:text-[var(--wa-text-primary)]'
              }`}
            >
              <span className={`relative inline-flex items-center justify-center ${active ? 'wa-nav-active-pop' : ''}`}>
                <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.2 : 1.8} />
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-[9px] font-mono font-bold leading-none text-white flex items-center justify-center tabular-nums shadow-sm">
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </span>
              <span className="text-[11px] leading-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
