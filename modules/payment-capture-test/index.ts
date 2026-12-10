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

/**
 * pending: awaiting the user's decision (also after a failed approval; see `error`)
 * imported: approved and saved as an expense · rejected: the user chose not to import it.
 */
export type WalletEventStatus = "pending" | "imported" | "rejected";

/** A captured Wallet payment candidate. It is not an expense until the user approves it. */
export interface WalletEvent {
  importId: string;
  sourcePackage: string;
  channelId: string;
  title: string | null;
  text: string | null;
  bigText: string | null;
  /** The notification's own timestamp (ms): when the payment happened. */
  occurredAt: number;
  capturedAt: number;
  status: WalletEventStatus;
  /** Failed approval attempts. */
  attempts: number;
  transactionId?: string | null;
  error?: string | null;
}

export type WalletEventChanges = Partial<
  Pick<WalletEvent, "status" | "transactionId" | "error" | "attempts">
>;

export interface WalletImportSettings {
  /** The user opted in to importing real Wallet payments. */
  enabled: boolean;
  /** The default category offered when reviewing a payment. */
  categoryId: string | null;
  /** The household the default category belongs to; ignored in any other household. */
  householdId: string | null;
  /** How many verified Wallet notification sources this build accepts; 0 captures nothing. */
  verifiedSourceCount: number;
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
  getWalletImportSettings(): WalletImportSettings;
  setWalletImportSettings(enabled: boolean, categoryId: string | null, householdId: string | null): void;
  getWalletEvents(): WalletEvent[];
  updateWalletEvent(importId: string, changes: WalletEventChanges): boolean;
  cancelWalletReviewNotification(importId: string): void;
  postTestImportPayment(testId: string, merchant: string, amountAgorot: number): string;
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

export const getWalletImportSettings = (): WalletImportSettings => requireModule().getWalletImportSettings();
export const setWalletImportSettings = (enabled: boolean, categoryId: string | null, householdId: string | null): void =>
  requireModule().setWalletImportSettings(enabled, categoryId, householdId);
export const getWalletEvents = (): WalletEvent[] => requireModule().getWalletEvents();
export const updateWalletEvent = (importId: string, changes: WalletEventChanges): boolean =>
  requireModule().updateWalletEvent(importId, changes);
/**
 * Posts a real TEST payment notification that the listener turns into a pending payment (same
 * review flow as real imports). The same test id again is a repeated delivery. Returns its import id.
 */
export const postTestImportPayment = (testId: string, merchant: string, amountAgorot: number): string =>
  requireModule().postTestImportPayment(testId, merchant, amountAgorot);
/** Removes a payment's "awaiting approval" notification, if it is still shown. */
export const cancelWalletReviewNotification = (importId: string): void =>
  requireModule().cancelWalletReviewNotification(importId);

/** Called when captured events (synthetic or Wallet), settings or the listener's connection change. */
export function addChangeListener(listener: () => void): { remove: () => void } {
  return requireModule().addListener("onChange", listener);
}
