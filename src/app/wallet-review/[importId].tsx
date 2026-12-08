import { Stack, useLocalSearchParams } from "expo-router";

import WalletReviewScreen from "../../screens/WalletImportsScreen/WalletReviewScreen";
import { strings } from "../../strings/he";

/**
 * Development builds only. Opened by the "awaiting approval" notification's deep link,
 * spendo://wallet-review/<import id>, or from the Wallet payments list.
 */
export default function WalletReviewRoute() {
  const { importId } = useLocalSearchParams<{ importId: string }>();
  // The notification percent-encodes the id ("wallet:…"); import ids never contain "%" themselves.
  const id = importId?.includes("%") ? decodeURIComponent(importId) : (importId ?? "");
  return (
    <>
      <Stack.Screen options={{ title: strings.WALLET_REVIEW_TITLE }} />
      <WalletReviewScreen importId={id} />
    </>
  );
}
