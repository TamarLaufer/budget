/**
 * Reads amount, currency and merchant from a captured Wallet payment notification.
 *
 * Deliberately conservative: anything it cannot read with certainty becomes a review item, never
 * a guessed expense. It does not know Wallet's exact wording on a given phone; walletImport.ts
 * keeps every result for user confirmation until that wording has been verified.
 */

export type WalletReviewReason =
  /** No amount with a currency was found. */
  | "NO_AMOUNT"
  /** More than one different amount: which one was paid is unclear. */
  | "AMBIGUOUS_AMOUNT"
  /** A currency other than ILS; no conversion is attempted. */
  | "FOREIGN_CURRENCY"
  /** Looks like a refund, reversal, cancellation or declined payment. */
  | "NOT_A_PURCHASE"
  /** An amount, but no merchant name. */
  | "NO_MERCHANT";

export type WalletParseResult =
  | { kind: "payment"; amountAgorot: number; currency: "ILS"; merchant: string }
  | { kind: "review"; reason: WalletReviewReason; amountAgorot?: number; currency?: string; merchant?: string };

export interface WalletNotificationText {
  title: string | null;
  text: string | null;
  bigText: string | null;
}

// Bidirectional-text controls Android adds around numbers in RTL locales, and non-breaking spaces.
const BIDI_CONTROLS = /[‎‏‪-‮⁦-⁩؜]/g;
const SPACES = /[   \t]+/g;

const CURRENCIES: Record<string, string> = {
  "₪": "ILS",
  'ש"ח': "ILS",
  "ש״ח": "ILS",
  ILS: "ILS",
  NIS: "ILS",
  $: "USD",
  USD: "USD",
  "€": "EUR",
  EUR: "EUR",
  "£": "GBP",
  GBP: "GBP",
};
const CURRENCY = `(₪|ש"ח|ש״ח|ILS|NIS|\\$|USD|€|EUR|£|GBP)`;
// 1,234.56 · 1234.56 · 1234,56 · 42 — thousands separators only as groups of three.
const NUMBER = `(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)`;
const SIGN = `([-−]?)`;
const AMOUNT_PATTERNS = [
  new RegExp(`${SIGN}\\s?${CURRENCY}\\s?${SIGN}\\s?${NUMBER}(?![\\d.,]*\\d)`, "gu"),
  new RegExp(`${SIGN}\\s?${NUMBER}\\s?${CURRENCY}`, "gu"),
];

// Wording that means money did not leave the account for a purchase. Matching any of it sends the
// notification to review; a false alarm costs a confirmation, a miss would cost a wrong expense.
const NOT_A_PURCHASE = [
  /\brefund/i,
  /\breturn(ed)?\b/i,
  /\brevers(al|ed)\b/i,
  /\bcredit(ed)?\b(?!\s*card)/i,
  /\bcancel+ed\b/i,
  /\bdeclined\b/i,
  /\bfailed\b/i,
  /החזר/,
  /זיכוי/,
  /זוכ(ה|תה)/,
  /בוטל/,
  /ביטול/,
  /נדח(ה|תה)/,
  /נכשל/,
];

interface FoundAmount {
  currency: string;
  amountAgorot: number;
  negative: boolean;
  /** The matched text, removed when deriving the merchant. */
  match: string;
}

function clean(value: string | null): string {
  return (value ?? "").replace(BIDI_CONTROLS, "").replace(SPACES, " ").trim();
}

/** "1,234.5" → 123450 without floating-point arithmetic. */
function toAgorot(number: string): number | null {
  const thousands = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(number);
  const normalized = thousands ? number.replace(/,/g, "") : number.replace(",", ".");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? "").padEnd(2, "0"));
  const agorot = whole * 100 + fraction;
  return Number.isSafeInteger(agorot) ? agorot : null;
}

function findAmounts(text: string): FoundAmount[] {
  const found: FoundAmount[] = [];
  for (const pattern of AMOUNT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const groups = match.slice(1).filter((g) => g !== undefined);
      const currencyToken = groups.find((g) => g in CURRENCIES);
      const numberToken = groups.find((g) => /\d/.test(g));
      if (!currencyToken || !numberToken) continue;
      const amountAgorot = toAgorot(numberToken);
      if (amountAgorot === null) continue;
      found.push({
        currency: CURRENCIES[currencyToken] ?? currencyToken,
        amountAgorot,
        negative: groups.some((g) => g === "-" || g === "−"),
        match: match[0],
      });
    }
  }
  return found;
}

/** The title without its amount, if what remains reads like a name. */
function merchantFrom(title: string, amounts: FoundAmount[]): string | null {
  let rest = title;
  for (const amount of amounts) rest = rest.split(amount.match).join(" ");
  rest = rest.replace(/\s+/g, " ").replace(/^[\s·•:–—-]+|[\s·•:–—-]+$/g, "").trim();
  return /\p{L}/u.test(rest) ? rest.slice(0, 100) : null;
}

export function parseWalletNotification(notification: WalletNotificationText): WalletParseResult {
  const title = clean(notification.title);
  const body = [clean(notification.text), clean(notification.bigText)].filter(Boolean).join("\n");
  const all = [title, body].filter(Boolean).join("\n");

  const amounts = findAmounts(all);
  const distinct = new Map(amounts.map((a) => [`${a.currency}:${a.amountAgorot}`, a]));
  const merchant = merchantFrom(title, amounts) ?? undefined;

  if (NOT_A_PURCHASE.some((pattern) => pattern.test(all)) || amounts.some((a) => a.negative)) {
    return { kind: "review", reason: "NOT_A_PURCHASE", merchant };
  }
  if (distinct.size === 0) return { kind: "review", reason: "NO_AMOUNT", merchant };
  if (distinct.size > 1) return { kind: "review", reason: "AMBIGUOUS_AMOUNT", merchant };

  const [amount] = [...distinct.values()] as [FoundAmount];
  if (amount.amountAgorot <= 0) return { kind: "review", reason: "NO_AMOUNT", merchant };
  if (amount.currency !== "ILS") {
    return { kind: "review", reason: "FOREIGN_CURRENCY", amountAgorot: amount.amountAgorot, currency: amount.currency, merchant };
  }
  if (!merchant) return { kind: "review", reason: "NO_MERCHANT", amountAgorot: amount.amountAgorot, currency: "ILS" };
  return { kind: "payment", amountAgorot: amount.amountAgorot, currency: "ILS", merchant };
}
