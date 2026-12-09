package expo.modules.paymentcapturetest

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/**
 * Development-only test harness for the notification-listener pipeline: reports permission and
 * listener state, posts a real synthetic payment notification, and reads or clears what the
 * listener captured. It never writes captured events itself; only the listener does.
 */
class PaymentCaptureTestModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val notificationManager: NotificationManager
    get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private val listenerComponent: ComponentName
    get() = ComponentName(context, SyntheticPaymentListenerService::class.java)

  private val mainHandler = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("PaymentCaptureTest")

    Events(CHANGE_EVENT)

    OnCreate {
      SyntheticPaymentStore.onChange = { sendEvent(CHANGE_EVENT, emptyMap<String, Any?>()) }
    }

    OnDestroy {
      SyntheticPaymentStore.onChange = null
      mainHandler.removeCallbacksAndMessages(null)
    }

    Function("getStatus") {
      ensureChannel()
      mapOf(
        "listenerAccessGranted" to isListenerAccessGranted(),
        "listenerConnected" to SyntheticPaymentListenerService.isConnected,
        "notificationsEnabled" to notificationManager.areNotificationsEnabled(),
        "testChannelEnabled" to isTestChannelEnabled(),
        "maxEvents" to SyntheticPaymentStore.MAX_EVENTS,
      )
    }

    Function("getEvents") {
      SyntheticPaymentStore.list(context).map(CapturedEvent::toMap)
    }

    Function("clearEvents") {
      SyntheticPaymentStore.clear(context)
      // Also take the test payments out of the tray, so nothing old is replayed into the history.
      notificationManager.activeNotifications
        .filter { it.tag == SyntheticPayment.NOTIFICATION_TAG }
        .forEach { notificationManager.cancel(it.tag, it.id) }
    }

    /** Posts the synthetic payment notification after [delaySeconds]; returns its event id. */
    Function("generateTestPayment") { delaySeconds: Int ->
      if (!SyntheticPayment.isSyntheticSourceAllowed(context)) {
        throw CodedException("ERR_NOT_DEVELOPMENT_BUILD", "Synthetic payments are only available in development builds", null)
      }
      ensureChannel()
      if (!notificationManager.areNotificationsEnabled()) {
        throw CodedException("ERR_NOTIFICATIONS_DISABLED", "Notifications are disabled for this app", null)
      }
      if (!isTestChannelEnabled()) {
        throw CodedException("ERR_CHANNEL_DISABLED", "The test notification channel is turned off", null)
      }
      val eventId = UUID.randomUUID().toString()
      val notification = buildTestNotification(eventId)
      val notificationId = nextNotificationId.incrementAndGet()
      val post = Runnable { notificationManager.notify(SyntheticPayment.NOTIFICATION_TAG, notificationId, notification) }
      if (delaySeconds > 0) mainHandler.postDelayed(post, delaySeconds.coerceAtMost(60) * 1000L) else post.run()
      eventId
    }

    /**
     * Posts a real TEST payment notification that the listener turns into a pending payment, to
     * exercise the review flow. Posting the same [testId] again is a repeated delivery.
     */
    Function("postTestImportPayment") { testId: String, merchant: String, amountAgorot: Int ->
      if (!SyntheticPayment.isSyntheticSourceAllowed(context)) {
        throw CodedException("ERR_NOT_DEVELOPMENT_BUILD", "Synthetic payments are only available in development builds", null)
      }
      ensureChannel()
      if (!notificationManager.areNotificationsEnabled()) {
        throw CodedException("ERR_NOTIFICATIONS_DISABLED", "Notifications are disabled for this app", null)
      }
      if (!isTestChannelEnabled()) {
        throw CodedException("ERR_CHANNEL_DISABLED", "The test notification channel is turned off", null)
      }
      val extras = Bundle().apply {
        putBoolean(SyntheticPayment.EXTRA_MARKER, true)
        putInt(SyntheticPayment.EXTRA_VERSION, SyntheticPayment.VERSION)
        putString(SyntheticPayment.EXTRA_TEST_ID, testId)
      }
      @Suppress("DEPRECATION")
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(context, SyntheticPayment.CHANNEL_ID)
      } else {
        Notification.Builder(context)
      }
      val amount = "₪%d.%02d".format(amountAgorot / 100, amountAgorot % 100)
      val notification = builder
        .setSmallIcon(smallIcon())
        .setContentTitle(merchant)
        .setContentText("תשלום מדומה (TEST) $amount")
        .setShowWhen(true)
        .setAutoCancel(true)
        .addExtras(extras)
        .build()
      // One tray slot per test id, so a replay replaces its earlier notification.
      notificationManager.notify(SyntheticPayment.TEST_IMPORT_TAG, testId.hashCode(), notification)
      SyntheticPayment.testImportId(testId)
    }

    /** Opens Spendo Dev's entry in notification-listener access settings (the list on older Android). */
    Function("openListenerSettings") {
      val detail = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
        .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, listenerComponent.flattenToString())
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !startSettings(detail)) {
        startSettings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
      }
    }

    /** Opens the app's notification (display) settings. */
    Function("openNotificationSettings") {
      val appNotifications = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !startSettings(appNotifications)) {
        startSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
      }
    }

    // Real Wallet imports (opt-in). Native stores candidates; JS parses them and, only when the user
    // approves one, submits it.

    Function("getWalletImportSettings") {
      WalletImportStore.settings(context) + mapOf("verifiedSourceCount" to WalletCapture.VERIFIED_SOURCES.size)
    }

    Function("setWalletImportSettings") { enabled: Boolean, categoryId: String?, householdId: String? ->
      WalletImportStore.saveSettings(context, enabled, categoryId, householdId)
    }

    Function("getWalletEvents") {
      WalletImportStore.list(context)
    }

    Function("updateWalletEvent") { importId: String, changes: Map<String, Any?> ->
      WalletImportStore.update(context, importId, changes)
    }

    Function("cancelWalletReviewNotification") { importId: String ->
      WalletReviewNotification.cancel(context, importId)
    }

    /** Asks the system to bind the listener again, when access is granted but it is not connected. */
    Function("requestRebind") {
      NotificationListenerService.requestRebind(listenerComponent)
    }
  }

  private fun isListenerAccessGranted(): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      return notificationManager.isNotificationListenerAccessGranted(listenerComponent)
    }
    val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
    return enabled.split(':').mapNotNull(ComponentName::unflattenFromString).contains(listenerComponent)
  }

  /** On Android 8+, the user can switch off just the test channel. */
  private fun isTestChannelEnabled(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val channel = notificationManager.getNotificationChannel(SyntheticPayment.CHANNEL_ID) ?: return true
    return channel.importance != NotificationManager.IMPORTANCE_NONE
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (notificationManager.getNotificationChannel(SyntheticPayment.CHANNEL_ID) != null) return
    val channel = NotificationChannel(SyntheticPayment.CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT)
    channel.description = CHANNEL_DESCRIPTION
    notificationManager.createNotificationChannel(channel)
  }

  private fun buildTestNotification(eventId: String): Notification {
    val extras = Bundle().apply {
      putBoolean(SyntheticPayment.EXTRA_MARKER, true)
      putInt(SyntheticPayment.EXTRA_VERSION, SyntheticPayment.VERSION)
      putString(SyntheticPayment.EXTRA_EVENT_ID, eventId)
      putString(SyntheticPayment.EXTRA_MERCHANT, SyntheticPayment.TEST_MERCHANT)
      putLong(SyntheticPayment.EXTRA_AMOUNT_AGOROT, SyntheticPayment.TEST_AMOUNT_AGOROT)
      putString(SyntheticPayment.EXTRA_CURRENCY, SyntheticPayment.TEST_CURRENCY)
    }
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(context, SyntheticPayment.CHANNEL_ID)
    } else {
      Notification.Builder(context)
    }
    return builder
      .setSmallIcon(smallIcon())
      .setContentTitle(NOTIFICATION_TITLE)
      .setContentText("${SyntheticPayment.TEST_MERCHANT} · ₪42.90")
      .setShowWhen(true)
      .setAutoCancel(true)
      .addExtras(extras)
      .build()
  }

  /** The monochrome icon expo-notifications generates, or the launcher icon. */
  private fun smallIcon(): Int {
    val generated = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (generated != 0) generated else context.applicationInfo.icon
  }

  private fun startSettings(intent: Intent): Boolean =
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (_: ActivityNotFoundException) {
      false
    }

  companion object {
    private const val CHANGE_EVENT = "onChange"
    private const val CHANNEL_NAME = "תשלומי בדיקה (פיתוח)"
    private const val CHANNEL_DESCRIPTION = "התראות תשלום מדומות לבדיקת קליטת התראות. גרסת פיתוח בלבד."
    private const val NOTIFICATION_TITLE = "תשלום בדיקה – Spendo Dev"
    private val nextNotificationId = AtomicInteger((System.currentTimeMillis() % 100_000).toInt())
  }
}
