import { parseWalletNotification } from "../paymentCapture/walletParser";

const parse = (title: string | null, text: string | null = null, bigText: string | null = null) =>
  parseWalletNotification({ title, text, bigText });

describe("parseWalletNotification", () => {
  it("reads a shekel amount and the merchant from the title", () => {
    expect(parse("סופר השכונה ₪42.90")).toEqual({ kind: "payment", amountAgorot: 4290, currency: "ILS", merchant: "סופר השכונה" });
    expect(parse("Cafe Noir", "₪ 18")).toEqual({ kind: "payment", amountAgorot: 1800, currency: "ILS", merchant: "Cafe Noir" });
  });

  it("ignores bidi controls and non-breaking spaces Android adds in RTL", () => {
    expect(parse("פיצה‏ ‎₪ 1,234.5‎")).toEqual({ kind: "payment", amountAgorot: 123450, currency: "ILS", merchant: "פיצה" });
  });

  it("converts to agorot without floating-point error", () => {
    expect(parse("Shop", "ILS 0.29")).toMatchObject({ amountAgorot: 29 });
    expect(parse("Shop", '19.99 ש"ח')).toMatchObject({ amountAgorot: 1999 });
    expect(parse("Shop", "₪12,5")).toMatchObject({ amountAgorot: 1250 });
  });

  it("treats the same amount repeated in title and body as one amount", () => {
    expect(parse("Shop ₪10", "Paid ₪10.00 with Visa")).toMatchObject({ kind: "payment", amountAgorot: 1000 });
  });

  it("sends refunds, reversals, cancellations and declines to review", () => {
    for (const text of ["Refund of ₪10", "זיכוי ₪10", "₪10 · ביטול עסקה", "Payment declined ₪10", "-₪10.00"]) {
      expect(parse("Shop", text)).toMatchObject({ kind: "review", reason: "NOT_A_PURCHASE" });
    }
  });

  it("does not guess between different amounts", () => {
    expect(parse("Shop", "₪10 and ₪12")).toMatchObject({ kind: "review", reason: "AMBIGUOUS_AMOUNT" });
  });

  it("does not convert foreign currencies", () => {
    expect(parse("Shop", "$12.00")).toEqual({
      kind: "review",
      reason: "FOREIGN_CURRENCY",
      amountAgorot: 1200,
      currency: "USD",
      merchant: "Shop",
    });
  });

  it("needs an amount with a currency and a merchant", () => {
    expect(parse("Shop", "Payment of 42")).toMatchObject({ kind: "review", reason: "NO_AMOUNT" });
    expect(parse("₪42.90")).toMatchObject({ kind: "review", reason: "NO_MERCHANT", amountAgorot: 4290 });
    expect(parse(null)).toMatchObject({ kind: "review", reason: "NO_AMOUNT" });
  });

  it("reads the development TEST fixtures exactly as Spendo Dev posts them", () => {
    // Expense-data fixtures in Spendo's own TEST wording, not a Cal, max or Wallet format.
    expect(parse("TEST מרכול א", "תשלום מדומה (TEST) ₪34.90")).toEqual({
      kind: "payment",
      amountAgorot: 3490,
      currency: "ILS",
      merchant: "TEST מרכול א",
    });
    expect(parse("TEST בית קפה ב", "תשלום מדומה (TEST) ₪73.80")).toMatchObject({ kind: "payment", amountAgorot: 7380 });
    expect(parse("TEST תחנת דלק ג", "תשלום מדומה (TEST) ₪63.00")).toMatchObject({ kind: "payment", amountAgorot: 6300 });
  });
});
