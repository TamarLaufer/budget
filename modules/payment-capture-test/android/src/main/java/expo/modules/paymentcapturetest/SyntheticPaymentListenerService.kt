package expo.modules.paymentcapturetest

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

/**
 * Receives every notification the system shares with listeners, and keeps only Spendo's own
 * synthetic test payments (see [SyntheticPayment.fromNotification]) and, once the user opts in,
 * Wallet payments from a verified source (see [WalletCapture.fromNotification]). Everything else
 * is dropped before its content is read; nothing about it is stored or logged.
 *
 * Runs whether or not Spendo's UI is open, once the user grants notification-listener access.
 */
class SyntheticPaymentListenerService : NotificationListenerService() {
  override fun onListenerConnected() {
    isConnected = true
    SyntheticPaymentStore.notifyChanged()
    // Test payments posted while the listener was unbound are still in the tray; the store
    // ignores any it already has.
    try {
      activeNotifications?.forEach(::capture)
    } catch (error: SecurityException) {
      Log.w(TAG, "Could not read active notifications", error)
    }
  }

  override fun onListenerDisconnected() {
    isConnected = false
    SyntheticPaymentStore.notifyChanged()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn != null) capture(sbn)
  }

  private fun capture(sbn: StatusBarNotification) {
    // TEST payments posted by this app for the review flow (development builds only).
    val testImport = SyntheticPayment.testImportFromNotification(this, sbn)
    if (testImport != null) {
      addCandidate(testImport, "TEST payment")
      return
    }
    val synthetic = SyntheticPayment.fromNotification(this, sbn)
    if (synthetic != null) {
      val stored = SyntheticPaymentStore.add(this, synthetic)
      Log.i(TAG, if (stored) "Captured synthetic event ${synthetic.id}" else "Duplicate synthetic event ${synthetic.id} ignored")
      return
    }
    // Real Wallet payments: only with the user's opt-in and from a verified source; see WalletCapture.
    val wallet = WalletCapture.fromNotification(this, sbn) ?: return
    addCandidate(wallet, "Wallet payment")
  }

  private fun addCandidate(candidate: WalletCapturedNotification, label: String) {
    val stored = WalletImportStore.add(this, candidate)
    // A new candidate only: a redelivered, approved or rejected payment never prompts again.
    if (stored) WalletReviewNotification.post(this, candidate)
    // The id is an opaque hash; the notification's content is never logged.
    Log.i(TAG, if (stored) "Captured $label ${candidate.importId}" else "Duplicate $label ${candidate.importId} ignored")
  }

  companion object {
    private const val TAG = "SpendoPaymentCapture"

    /** Whether the system has bound this listener in the current process. */
    @Volatile
    var isConnected = false
      private set
  }
}
