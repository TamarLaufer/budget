import { Stack } from "expo-router";

import PaymentCaptureTestScreen from "../screens/PaymentCaptureTestScreen/PaymentCaptureTestScreen";
import { strings } from "../strings/he";

/** Development builds only: the root layout registers this route only when the module is linked. */
export default function PaymentCaptureTestRoute() {
  return (
    <>
      <Stack.Screen options={{ title: strings.PAYMENT_CAPTURE_TEST }} />
      <PaymentCaptureTestScreen />
    </>
  );
}
