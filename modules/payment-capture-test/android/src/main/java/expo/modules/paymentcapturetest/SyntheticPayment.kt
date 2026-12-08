package expo.modules.paymentcapturetest

import android.content.Context
import android.os.Build
import android.service.notification.StatusBarNotification
import java.util.UUID

/**
 * The synthetic test payment: how the generator marks it and how the listener recognizes it.
 *
 * A notification is accepted only when every check passes. Checks run in order, cheapest and
 * most identifying first, and none reads the notification's displayed text: a notification from
 * any other app (Wallet, a bank, SMS, an authentication app) is rejected by package name alone,
 * which the system sets and other apps cannot fake.
 */
internal object SyntheticPayment {
  const val CHANNEL_ID = "spendo-payment-capture-test"
  const val NOTIFICATION_TAG = "spendo-synthetic-payment"

  const val EXTRA_MARKER = "spendo.paymentCaptureTest.synthetic"
  const val EXTRA_VERSION = "spendo.paymentCaptureTest.version"
  const val EXTRA_EVENT_ID = "spendo.paymentCaptureTest.eventId"
  const val EXTRA_MERCHANT = "spendo.paymentCaptureTest.merchant"
  const val EXTRA_AMOUNT_AGOROT = "spendo.paymentCaptureTest.amountAgorot"
  const val EXTRA_CURRENCY = "spendo.paymentCaptureTest.currency"
  const val VERSION = 1

  const val TEST_MERCHANT = "בית עסק לבדיקה"
  const val TEST_AMOUNT_AGOROT = 4290L
  const val TEST_CURRENCY = "ILS"

  /**
   * Defense in depth: the module is only linked into development builds, whose package ends in
   * ".dev". Should it ever end up in another build, the listener still accepts nothing.
   */
  fun isSyntheticSourceAllowed(context: Context): Boolean =
    context.packageName.endsWith(".dev")

  /** The captured event, or null when the notification is not our synthetic test payment. */
  fun fromNotification(context: Context, sbn: StatusBarNotification): CapturedEvent? {
    if (!isSyntheticSourceAllowed(context)) return null
    if (sbn.packageName != context.packageName) return null
    if (sbn.tag != NOTIFICATION_TAG) return null
    val notification = sbn.notification ?: return null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notification.channelId != CHANNEL_ID) return null
    val extras = notification.extras ?: return null
    if (!extras.getBoolean(EXTRA_MARKER, false)) return null
    if (extras.getInt(EXTRA_VERSION, 0) != VERSION) return null

    val id = extras.getString(EXTRA_EVENT_ID)?.takeIf(::isUuid) ?: return null
    val merchant = extras.getString(EXTRA_MERCHANT)?.takeIf { it.isNotBlank() && it.length <= 100 } ?: return null
    val amountAgorot = extras.getLong(EXTRA_AMOUNT_AGOROT, -1L).takeIf { it in 1..100_000_000L } ?: return null
    val currency = extras.getString(EXTRA_CURRENCY)?.takeIf { it == TEST_CURRENCY } ?: return null

    return CapturedEvent(
      id = id,
      merchant = merchant,
      amountAgorot = amountAgorot,
      currency = currency,
      postedAt = sbn.postTime,
      capturedAt = System.currentTimeMillis(),
    )
  }

  private fun isUuid(value: String): Boolean =
    try {
      UUID.fromString(value).toString() == value.lowercase()
    } catch (_: IllegalArgumentException) {
      false
    }
}

internal data class CapturedEvent(
  val id: String,
  val merchant: String,
  val amountAgorot: Long,
  val currency: String,
  /** When the notification was posted (system time, ms). */
  val postedAt: Long,
  /** When the listener stored it (ms). */
  val capturedAt: Long,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "id" to id,
    "merchant" to merchant,
    "amountAgorot" to amountAgorot.toDouble(),
    "currency" to currency,
    "postedAt" to postedAt.toDouble(),
    "capturedAt" to capturedAt.toDouble(),
  )
}
