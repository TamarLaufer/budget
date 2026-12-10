import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

import {
  addChangeListener,
  getStatus,
  getWalletEvents,
  getWalletImportSettings,
  isPaymentCaptureTestAvailable,
  type WalletEvent,
  type WalletImportSettings,
} from "../../modules/payment-capture-test";

interface Snapshot {
  settings: WalletImportSettings | null;
  /** Newest first. */
  events: WalletEvent[];
  listenerAccessGranted: boolean;
}

function read(): Snapshot {
  if (!isPaymentCaptureTestAvailable) return { settings: null, events: [], listenerAccessGranted: false };
  return {
    settings: getWalletImportSettings(),
    events: getWalletEvents().sort((a, b) => b.occurredAt - a.occurredAt),
    listenerAccessGranted: getStatus().listenerAccessGranted,
  };
}

/** Wallet import settings and captured payments, kept current like usePaymentCaptureTest. */
export function useWalletImportState(): Snapshot & { refresh: () => void } {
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
