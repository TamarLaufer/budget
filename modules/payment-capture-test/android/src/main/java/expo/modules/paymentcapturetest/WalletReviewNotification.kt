package expo.modules.paymentcapturetest

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log

/**
 * The local "payment awaiting approval" notification for a captured Wallet payment.
 *
 * Tapping it opens Spendo Dev's review screen through a deep link addressed to this package only
 * (the "spendo" scheme is shared with the production app). The screen is a normal route, so the
 * existing sign-in and app lock apply. Dismissing the notification changes nothing: the payment
 * stays pending in [WalletImportStore] and is reachable from Settings.
 */
internal object WalletReviewNotification {
  private const val CHANNEL_ID = "spendo_wallet_review"
  private const val CHANNEL_NAME = "תשלומים לאישור (פיתוח)"
  private const val CHANNEL_DESCRIPTION = "תשלום שזוהה ב-Google Wallet וממתין לאישור לפני שיירשם כהוצאה."
  private const val TITLE = "תשלום חדש ממתין לאישור"
  private const val TEXT = "הקישו כדי לבדוק ולאשר או לדחות."
  private const val TAG = "SpendoWalletImport"

  fun post(context: Context, capture: WalletCapturedNotification) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (!manager.areNotificationsEnabled()) {
      Log.i(TAG, "Notifications are off; ${capture.importId} waits in Spendo without a notification")
      return
    }
    ensureChannel(manager)
    val open = Intent(Intent.ACTION_VIEW, reviewUri(capture.importId))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val tap = PendingIntent.getActivity(
      context,
      notificationId(capture.importId),
      open,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val summary = listOfNotNull(capture.title, capture.text).joinToString(" · ").take(200)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(context, CHANNEL_ID)
    } else {
      Notification.Builder(context)
    }
    val notification = builder
      .setSmallIcon(smallIcon(context))
      .setContentTitle(TITLE)
      .setContentText(summary.ifEmpty { TEXT })
      .setStyle(Notification.BigTextStyle().bigText(if (summary.isEmpty()) TEXT else "$summary\n$TEXT"))
      .setWhen(capture.occurredAt)
      .setShowWhen(true)
      .setContentIntent(tap)
      .setAutoCancel(true)
      .build()
    manager.notify(TAG, notificationId(capture.importId), notification)
  }

  /** Removes the notification once the payment was approved or rejected. */
  fun cancel(context: Context, importId: String) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.cancel(TAG, notificationId(importId))
  }

  /** spendo://wallet-review/<import id>, matching the Expo Router route wallet-review/[importId]. */
  private fun reviewUri(importId: String): Uri = Uri.parse("spendo://wallet-review/${Uri.encode(importId)}")

  private fun notificationId(importId: String): Int = importId.hashCode()

  private fun ensureChannel(manager: NotificationManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH)
    channel.description = CHANNEL_DESCRIPTION
    manager.createNotificationChannel(channel)
  }

  /** The monochrome icon expo-notifications generates, or the launcher icon. */
  private fun smallIcon(context: Context): Int {
    val generated = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (generated != 0) generated else context.applicationInfo.icon
  }
}
