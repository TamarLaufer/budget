import {
  cancelWalletReviewNotification,
  getWalletEvents,
  updateWalletEvent,
  type WalletEvent,
} from "../../modules/payment-capture-test";
import { messageFromUnknown } from "../api/errorMessage";
import { toDateOnly } from "../budget/period";
import type { AppDispatch } from "../store";
import { createTransaction } from "../store/slices/transactionsSlice";
import { parseWalletNotification, type WalletParseResult } from "./walletParser";

/**
 * Captured Wallet payments are candidates, never expenses on their own. They live only in the
 * capture module's local storage, so they cannot reach totals, budgets or the server's budget
 * alerts. Only the user's approval creates the expense, through the normal authenticated
 * transaction API with the payment's stable import id.
 */

export function parseCandidate(event: WalletEvent): WalletParseResult {
  return parseWalletNotification(event);
}

/** Whether the notification was read with certainty; otherwise it can only be rejected. */
export function canApprove(event: WalletEvent): boolean {
  return event.status === "pending" && parseCandidate(event).kind === "payment";
}

export function findCandidate(importId: string): WalletEvent | null {
  return getWalletEvents().find((e) => e.importId === importId) ?? null;
}

const approvals = new Map<string, Promise<string>>();

/**
 * Creates exactly one expense for the candidate and returns its transaction id.
 *
 * Repeated taps share the one request in flight. A retry after a failure, or after the app died
 * between the server saving the expense and this device recording it, sends the same import id,
 * and the server answers with the expense it already has. The expense reaches the store (and the
 * totals derived from it) only once the server confirmed it.
 */
export function approveWalletCandidate(dispatch: AppDispatch, importId: string, categoryId: string): Promise<string> {
  let approval = approvals.get(importId);
  if (!approval) {
    approval = approve(dispatch, importId, categoryId).finally(() => approvals.delete(importId));
    approvals.set(importId, approval);
  }
  return approval;
}

async function approve(dispatch: AppDispatch, importId: string, categoryId: string): Promise<string> {
  const event = findCandidate(importId);
  if (!event) throw new Error("This payment is no longer stored");
  if (event.status === "imported" && event.transactionId) return event.transactionId;
  if (event.status !== "pending") throw new Error("This payment was rejected");
  const parsed = parseCandidate(event);
  if (parsed.kind !== "payment") throw new Error("This payment could not be read with certainty");

  try {
    const transaction = await dispatch(
      createTransaction({
        type: "EXPENSE",
        amountAgorot: parsed.amountAgorot,
        categoryId,
        description: parsed.merchant,
        transactionDate: toDateOnly(new Date(event.occurredAt)),
        importId: event.importId,
      }),
    ).unwrap();
    updateWalletEvent(importId, { status: "imported", transactionId: transaction.id, error: null });
    cancelWalletReviewNotification(importId);
    return transaction.id;
  } catch (error) {
    // Still pending: the user can approve again (same import id) or reject it.
    updateWalletEvent(importId, { error: messageFromUnknown(error), attempts: (event.attempts ?? 0) + 1 });
    throw error;
  }
}

/**
 * Rejects a candidate without creating anything. The capture module remembers its import id, so
 * a repeated delivery of the same notification does not prompt again.
 */
export function rejectWalletCandidate(importId: string): void {
  if (approvals.has(importId)) throw new Error("This payment is being imported");
  const event = findCandidate(importId);
  if (!event) return;
  if (event.status === "imported") throw new Error("An imported payment cannot be rejected");
  updateWalletEvent(importId, { status: "rejected", error: null });
  cancelWalletReviewNotification(importId);
}
