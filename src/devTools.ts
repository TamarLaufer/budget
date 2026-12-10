import { isPaymentCaptureTestAvailable } from "../modules/payment-capture-test";

/**
 * Development-only entry points. Both conditions are absent from a production build of Spendo:
 * `__DEV__` is false in every release bundle, and the payment-capture test module (with its
 * notification listener and synthetic payment generator) is linked only into the development
 * variant (see plugins/withPaymentCaptureTest). So none of these can appear in production.
 */
export interface DevelopmentToolsInput {
  /** A development (Metro) bundle. */
  devBundle: boolean;
  /** The payment-capture test module is linked (development variant only). */
  captureTestModule: boolean;
}

export type DevelopmentTool = "paymentCaptureTest" | "animationPractice";

export function developmentTools({ devBundle, captureTestModule }: DevelopmentToolsInput): DevelopmentTool[] {
  const tools: DevelopmentTool[] = [];
  // TEST payment fixtures, synthetic notifications and listener diagnostics live on this screen.
  if (captureTestModule) tools.push("paymentCaptureTest");
  if (devBundle) tools.push("animationPractice");
  return tools;
}

export const currentDevelopmentTools = developmentTools({
  devBundle: __DEV__,
  captureTestModule: isPaymentCaptureTestAvailable,
});
