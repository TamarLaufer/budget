import { getWalletEvents, isPaymentCaptureTestAvailable } from "../../modules/payment-capture-test";

export const PENDING_PAYMENTS_PATH = "/wallet-imports" as const;

const REVIEW_LINK = /^(?:[a-z][a-z0-9+.-]*:\/\/)?\/?wallet-review\/([^/?#]+)/i;

/** The import id a review link points to, or null for any other link. */
export function reviewLinkImportId(path: string): string | null {
  const match = REVIEW_LINK.exec(path);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/**
 * Where an incoming system link should go. A review link opens its review screen only while the
 * payment is still pending; once it was approved or rejected (or is no longer stored), the same
 * link, e.g. replayed by Android when a task launched from the notification is reopened, leads to
 * the pending-payments list instead, never to another approval opportunity. Every other link is
 * left as it is. The destination's sign-in and app-lock guards apply either way.
 */
export function redirectReviewLink(path: string): string {
  const importId = reviewLinkImportId(path);
  if (importId === null) return path;
  if (!isPaymentCaptureTestAvailable) return "/";
  const event = getWalletEvents().find((e) => e.importId === importId);
  return event?.status === "pending" ? path : PENDING_PAYMENTS_PATH;
}
