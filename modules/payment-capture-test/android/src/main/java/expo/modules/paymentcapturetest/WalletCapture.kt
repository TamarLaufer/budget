package expo.modules.paymentcapturetest

import android.app.Notification
import android.content.Context
import android.os.Build
import android.service.notification.StatusBarNotification
import android.util.Base64
import java.security.MessageDigest

/**
 * Real Google Wallet payment notifications, captured only after the user opts in.
 *
 * Only notifications from a verified (package, channel) pair are accepted; that check runs before
 * any content is read, so other Google Play services notifications, SMS, authentication codes and
 * every other app are dropped unread. Accepted notifications are stored raw (title and text) and
 * parsed in JS, where the parser is unit-tested; nothing here interprets amounts or merchants.
 */
internal object WalletCapture {
  /**
   * (package, notification channel) pairs verified on a real device to carry Wallet payment
   * notifications. Fill only from observed evidence; see docs in PaymentCaptureTestModule.
   */
  val VERIFIED_SOURCES: Set<Pair<String, String>> = emptySet()

  fun isVerifiedSource(sbn: StatusBarNotification): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    val channelId = sbn.notification?.channelId ?: return false
    return (sbn.packageName to channelId) in VERIFIED_SOURCES
  }

  /** The captured payment notification, or null when it is not one we may read. */
  fun fromNotification(context: Context, sbn: StatusBarNotification): WalletCapturedNotification? {
    if (!SyntheticPayment.isSyntheticSourceAllowed(context)) return null // development builds only
    if (!WalletImportStore.isEnabled(context)) return null
    if (!isVerifiedSource(sbn)) return null

    val notification = sbn.notification ?: return null
    val extras = notification.extras ?: return null
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.take(MAX_TEXT)
    val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.take(MAX_TEXT)
    val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.take(MAX_TEXT)
    if (title.isNullOrBlank() && text.isNullOrBlank() && bigText.isNullOrBlank()) return null

    // `when` is set by the poster and survives updates of the same notification, unlike postTime;
    // with the notification key it identifies one payment, so redelivery maps to the same id.
    val occurredAt = if (notification.`when` > 0) notification.`when` else sbn.postTime
    return WalletCapturedNotification(
      importId = importIdOf(sbn.packageName, sbn.key, occurredAt),
      sourcePackage = sbn.packageName,
      channelId = notification.channelId ?: "",
      title = title,
      text = text,
      bigText = bigText,
      occurredAt = occurredAt,
      capturedAt = System.currentTimeMillis(),
    )
  }

  /** "wallet:" + URL-safe base64 of SHA-256(package, key, when): stable, opaque, server-valid. */
  fun importIdOf(packageName: String, key: String, occurredAt: Long): String {
    val digest = MessageDigest.getInstance("SHA-256").digest("$packageName|$key|$occurredAt".toByteArray(Charsets.UTF_8))
    val encoded = Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    return "wallet:$encoded"
  }

  private const val MAX_TEXT = 500
}

internal data class WalletCapturedNotification(
  val importId: String,
  val sourcePackage: String,
  val channelId: String,
  val title: String?,
  val text: String?,
  val bigText: String?,
  val occurredAt: Long,
  val capturedAt: Long,
)
