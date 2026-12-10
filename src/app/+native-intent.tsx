import { redirectReviewLink } from "../paymentCapture/reviewLink";

/**
 * Rewrites incoming system links (cold start and while running) before Expo Router handles them.
 * Only payment-review links are affected; see redirectReviewLink. Must never throw.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return redirectReviewLink(path);
  } catch {
    return "/";
  }
}
