import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

import {
  addChangeListener,
  getEvents,
  getStatus,
  isPaymentCaptureTestAvailable,
  type CapturedTestEvent,
  type PaymentCaptureStatus,
} from "../../modules/payment-capture-test";

interface Snapshot {
  status: PaymentCaptureStatus | null;
  events: CapturedTestEvent[];
}

/** Native reads are synchronous and cheap (a permission check and a small SharedPreferences read). */
function read(): Snapshot {
  if (!isPaymentCaptureTestAvailable) return { status: null, events: [] };
  return { status: getStatus(), events: getEvents() };
}

/**
 * Listener status and captured test events, read from native on mount, whenever the listener
 * reports a change, and when the app returns to the foreground (e.g. from system settings).
 */
export function usePaymentCaptureTest(): Snapshot & { refresh: () => void } {
  const [snapshot, setSnapshot] = useState(read);
  const refresh = useCallback(() => setSnapshot(read()), []);

  useEffect(() => {
    if (!isPaymentCaptureTestAvailable) return;
    const changes = addChangeListener(refresh);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      changes.remove();
      appState.remove();
    };
  }, [refresh]);

  return { ...snapshot, refresh };
}
