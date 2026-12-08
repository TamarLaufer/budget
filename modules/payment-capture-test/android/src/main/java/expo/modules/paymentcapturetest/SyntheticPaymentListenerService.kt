package expo.modules.paymentcapturetest

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log

/**
 * Receives every notification the system shares with listeners, and keeps only Spendo's own
 * synthetic test payments (see [SyntheticPayment.fromNotification]). Everything else is dropped
 * before its content is read; nothing about it is stored or logged.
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
    val event = SyntheticPayment.fromNotification(this, sbn) ?: return
    val stored = SyntheticPaymentStore.add(this, event)
    Log.i(TAG, if (stored) "Captured synthetic event ${event.id}" else "Duplicate synthetic event ${event.id} ignored")
  }

  companion object {
    private const val TAG = "SpendoPaymentCapture"

    /** Whether the system has bound this listener in the current process. */
    @Volatile
    var isConnected = false
      private set
  }
}
