import { eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { globalTemplates } from '../db/schema.ts';
import { parseCustomEmojiMap, type TelegramCustomEmojiMap } from './telegram.ts';

export const GLOBAL_LISTING_CUSTOM_EMOJIS_KEY = 'listing_custom_emojis';

export function getTenantListingCustomEmojisKey(tenantId: number): string {
  return `${GLOBAL_LISTING_CUSTOM_EMOJIS_KEY}:${tenantId}`;
}

/**
 * Loads optional Telegram Custom Emoji IDs from the existing `global_templates` table.
 * Priority: tenant-specific key (`listing_custom_emojis:<tenantId>`) -> global key (`listing_custom_emojis`) -> {}.
 * Never throws or blocks publishing if DB row is missing or invalid JSON.
 */
export async function loadListingCustomEmojiMap(
  tenantId: number,
): Promise<TelegramCustomEmojiMap> {
  try {
    const tenantKey = getTenantListingCustomEmojisKey(tenantId);
    const keys = tenantId > 0 ? [tenantKey, GLOBAL_LISTING_CUSTOM_EMOJIS_KEY] : [GLOBAL_LISTING_CUSTOM_EMOJIS_KEY];
    const rows = await db
      .select({ key: globalTemplates.key, content: globalTemplates.content })
      .from(globalTemplates)
      .where(inArray(globalTemplates.key, keys));

    const tenantRow = rows.find((r) => r.key === tenantKey);
    if (tenantRow?.content) {
      return parseCustomEmojiMap(tenantRow.content);
    }
    const globalRow = rows.find((r) => r.key === GLOBAL_LISTING_CUSTOM_EMOJIS_KEY);
    if (globalRow?.content) {
      return parseCustomEmojiMap(globalRow.content);
    }
    return {};
  } catch {
    return {};
  }
}

/**
 * Convenience helper to look up a single tenant-scoped template row safely.
 */
export async function getListingTemplateContent(tenantId: number): Promise<string | null> {
  try {
    const [row] = await db
      .select({ content: globalTemplates.content })
      .from(globalTemplates)
      .where(eq(globalTemplates.key, `listing_format:${tenantId}`))
      .limit(1);
    return row?.content || null;
  } catch {
    return null;
  }
}
