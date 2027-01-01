/**
 * E’lon sarlavhasi (va sotib olish so‘rovi qisqa tavsifi) uchun umumiy tekshiruv.
 * Ruxsat etilgan: o‘zbekcha lotin (barcha diakritik/apostrof belgilari bilan), kirill,
 * raqamlar, bo‘shliq va asosiy tinish belgilari.
 */

const ALLOWED_TITLE_CHARS_RE = /^[a-zA-Z\u00C0-\u024F\u0400-\u04FF0-9 \t'‘’ʻ`.,!?\-—–:;()\/+#&%]+$/;
const ALLOWED_MULTILINE_CHARS_RE = /^[a-zA-Z\u00C0-\u024F\u0400-\u04FF0-9 \t'‘’ʻ`.,!?\-—–:;()\/+#&%\r\n]+$/;
const LETTER_RE = /[a-zA-Z\u00C0-\u024F\u0400-\u04FF]/g;

export interface TitleValidationOptions {
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  fieldLabel?: string;
  allowNewlines?: boolean;
}

export type TitleValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

export function validateListingTitle(
  raw: string,
  opts: TitleValidationOptions = {},
): TitleValidationResult {
  const {
    required = true,
    minLength = 4,
    maxLength = 120,
    fieldLabel = 'Sarlavha',
    allowNewlines = false,
  } = opts;

  const trimmed = String(raw ?? '').trim();

  if (!trimmed) {
    if (required) {
      return {
        ok: false,
        error: `${fieldLabel} kamida ${minLength} ta belgidan iborat bo‘lsin.`,
      };
    }
    return { ok: true, value: '' };
  }

  if (trimmed.length < minLength) {
    return {
      ok: false,
      error: `${fieldLabel} kamida ${minLength} ta belgidan iborat bo‘lsin.`,
    };
  }

  if (trimmed.length > maxLength) {
    return {
      ok: false,
      error: `${fieldLabel} ko‘pi bilan ${maxLength} ta belgidan oshmasin.`,
    };
  }

  const pattern = allowNewlines ? ALLOWED_MULTILINE_CHARS_RE : ALLOWED_TITLE_CHARS_RE;
  if (!pattern.test(trimmed)) {
    return {
      ok: false,
      error: `${fieldLabel}da faqat o‘zbekcha lotin, kirill harflar, raqam, bo‘shliq va asosiy tinish belgilari ishlatilsin.`,
    };
  }

  const letterCount = (trimmed.match(LETTER_RE) || []).length;
  if (letterCount < 2) {
    return {
      ok: false,
      error: `${fieldLabel}da kamida 2 ta harf bo‘lishi kerak.`,
    };
  }

  return { ok: true, value: trimmed };
}
