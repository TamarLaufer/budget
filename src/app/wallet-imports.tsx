import { Stack } from "expo-router";

import WalletImportsScreen from "../screens/WalletImportsScreen/WalletImportsScreen";
import { strings } from "../strings/he";

/** Development builds only: the root layout registers this route only when the module is linked. */
export default function WalletImportsRoute() {
  return (
    <>
      <Stack.Screen options={{ title: strings.WALLET_IMPORTS_TITLE }} />
      <WalletImportsScreen />
    </>
  );
}
