import { useCallback, useEffect, useState } from "react";

import { getWalletEvents, isPaymentCaptureTestAvailable } from "../../../modules/payment-capture-test";
import type { TransactionDto } from "../../../shared/api";
import { api } from "../../api/endpoints";
import { messageFromUnknown } from "../../api/errorMessage";
import { toDateOnly } from "../../budget/period";
import { parseCandidate } from "../../paymentCapture/walletImport";
import type { CalStatement } from "../../statementImport/calStatement";
import { monthsToCheck, type PendingNotificationPayment } from "../../statementImport/statementMatching";

/** Captured notification payments still awaiting approval (development builds only). */
function pendingNotificationPayments(): PendingNotificationPayment[] {
  if (!isPaymentCaptureTestAvailable) return [];
  return getWalletEvents().flatMap((event) => {
    if (event.status !== "pending") return [];
    const parsed = parseCandidate(event);
    if (parsed.kind !== "payment") return [];
    return [{ importId: event.importId, merchant: parsed.merchant, amountAgorot: parsed.amountAgorot, date: toDateOnly(new Date(event.occurredAt)) }];
  });
}

type Loaded = { expenses: TransactionDto[]; pending: PendingNotificationPayment[] } | { error: string };

async function loadMatches(statement: CalStatement): Promise<Loaded> {
  try {
    const lists = await Promise.all(
      monthsToCheck(statement.rows).map((period) => api.transactions.list({ ...period, type: "EXPENSE" })),
    );
    // The server lists at most 1000 per request (TRANSACTION_LIST_LIMIT); a full page may be cut off.
    if (lists.some((list) => list.length >= 1000)) throw new Error("Too many expenses in one month to check");
    return { expenses: lists.flat(), pending: pendingNotificationPayments() };
  } catch (e) {
    return { error: messageFromUnknown(e) };
  }
}

/**
 * The household's expenses around the statement's dates, straight from the server (not the
 * store, which holds only the month on screen), plus pending notification payments. Importing is
 * blocked until this loaded: without it, nothing could be flagged.
 */
export function useStatementMatches(statement: CalStatement) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const reload = useCallback(async () => {
    setLoaded(null);
    setLoaded(await loadMatches(statement));
  }, [statement]);

  // The preview is keyed by its statement, so this loads once per picked file.
  useEffect(() => {
    let active = true;
    void loadMatches(statement).then((result) => {
      if (active) setLoaded(result);
    });
    return () => {
      active = false;
    };
  }, [statement]);

  return {
    expenses: loaded && "expenses" in loaded ? loaded.expenses : null,
    pending: loaded && "pending" in loaded ? loaded.pending : [],
    error: loaded && "error" in loaded ? loaded.error : null,
    reload,
  };
}
