import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";

/** Development-only notification-capture test. See android/…/PaymentCaptureTestModule.kt. */

export interface PaymentCaptureStatus {
  /** The user allowed Spendo Dev in Android's "notification access" (listener) settings. */
  listenerAccessGranted: boolean;
  /** The system has bound the listener in the running app process. */
  listenerConnected: boolean;
  /** The app may display notifications (POST_NOTIFICATIONS on Android 13+, app-level switch). */
  notificationsEnabled: boolean;
  /** The test notification channel is not switched off. */
  testChannelEnabled: boolean;
  maxEvents: number;
}

export interface CapturedTestEvent {
  id: string;
  merchant: string;
  amountAgorot: number;
  currency: string;
  postedAt: number;
  capturedAt: number;
}

type Events = { onChange: () => void };

declare class PaymentCaptureTestModule extends NativeModule<Events> {
  getStatus(): PaymentCaptureStatus;
  getEvents(): CapturedTestEvent[];
  clearEvents(): void;
  generateTestPayment(delaySeconds: number): string;
  openListenerSettings(): void;
  openNotificationSettings(): void;
  requestRebind(): void;
}

/** Linked into Android development builds only (plugins/withPaymentCaptureTest.js); null elsewhere. */
const nativeModule =
  Platform.OS === "android" ? requireOptionalNativeModule<PaymentCaptureTestModule>("PaymentCaptureTest") : null;

export const isPaymentCaptureTestAvailable = nativeModule !== null;

function requireModule(): PaymentCaptureTestModule {
  if (!nativeModule) throw new Error("Payment capture test is not available in this build");
  return nativeModule;
}

export const getStatus = (): PaymentCaptureStatus => requireModule().getStatus();
export const getEvents = (): CapturedTestEvent[] => requireModule().getEvents();
export const clearEvents = (): void => requireModule().clearEvents();
/** Posts a real synthetic payment notification, optionally after a delay; returns its event id. */
export const generateTestPayment = (delaySeconds = 0): string => requireModule().generateTestPayment(delaySeconds);
export const openListenerSettings = (): void => requireModule().openListenerSettings();
export const openNotificationSettings = (): void => requireModule().openNotificationSettings();
export const requestRebind = (): void => requireModule().requestRebind();

/** Called when captured events or the listener's connection change. */
export function addChangeListener(listener: () => void): { remove: () => void } {
  return requireModule().addListener("onChange", listener);
}
