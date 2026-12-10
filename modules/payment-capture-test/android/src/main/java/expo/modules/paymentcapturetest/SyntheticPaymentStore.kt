package expo.modules.paymentcapturetest

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Captured synthetic events in app-private SharedPreferences, newest first, at most [MAX_EVENTS].
 *
 * Event ids seen recently are remembered separately (and survive "clear"), so a notification the
 * system delivers again (an update, or a replay when the listener reconnects) is stored once.
 */
internal object SyntheticPaymentStore {
  const val MAX_EVENTS = 20
  private const val MAX_SEEN_IDS = 100
  private const val PREFS = "spendo_payment_capture_test"
  private const val KEY_EVENTS = "events"
  private const val KEY_SEEN_IDS = "seenIds"
  private const val TAG = "SpendoPaymentCapture"

  private val lock = Any()

  /** Set by the module while JS is running, to tell the screen something changed. */
  @Volatile
  var onChange: (() -> Unit)? = null

  /** Stores the event unless its id was already seen. True when it was stored. */
  fun add(context: Context, event: CapturedEvent): Boolean {
    synchronized(lock) {
      val seen = readSeenIds(context)
      if (event.id in seen) return false
      val events = (listOf(event) + readEvents(context)).take(MAX_EVENTS)
      val seenIds = (listOf(event.id) + seen).take(MAX_SEEN_IDS)
      prefs(context).edit()
        .putString(KEY_EVENTS, JSONArray(events.map(::toJson)).toString())
        .putString(KEY_SEEN_IDS, JSONArray(seenIds).toString())
        .commit()
    }
    notifyChanged()
    return true
  }

  fun list(context: Context): List<CapturedEvent> = synchronized(lock) { readEvents(context) }

  /** Clears the visible history; the seen ids stay, so old deliveries are not stored again. */
  fun clear(context: Context) {
    synchronized(lock) { prefs(context).edit().remove(KEY_EVENTS).commit() }
    notifyChanged()
  }

  fun notifyChanged() {
    try {
      onChange?.invoke()
    } catch (error: Throwable) {
      Log.w(TAG, "Change listener failed", error)
    }
  }

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun readEvents(context: Context): List<CapturedEvent> {
    val array = readArray(context, KEY_EVENTS) ?: return emptyList()
    return (0 until array.length()).mapNotNull { index -> array.optJSONObject(index)?.let(::fromJson) }
  }

  private fun readSeenIds(context: Context): List<String> {
    val array = readArray(context, KEY_SEEN_IDS) ?: return emptyList()
    return (0 until array.length()).mapNotNull { index -> array.optString(index).takeIf { it.isNotEmpty() } }
  }

  private fun readArray(context: Context, key: String): JSONArray? {
    val raw = prefs(context).getString(key, null) ?: return null
    return try {
      JSONArray(raw)
    } catch (error: JSONException) {
      Log.w(TAG, "Ignoring unreadable $key", error)
      null
    }
  }

  private fun toJson(event: CapturedEvent) = JSONObject()
    .put("id", event.id)
    .put("merchant", event.merchant)
    .put("amountAgorot", event.amountAgorot)
    .put("currency", event.currency)
    .put("postedAt", event.postedAt)
    .put("capturedAt", event.capturedAt)

  private fun fromJson(json: JSONObject): CapturedEvent? =
    try {
      CapturedEvent(
        id = json.getString("id"),
        merchant = json.getString("merchant"),
        amountAgorot = json.getLong("amountAgorot"),
        currency = json.getString("currency"),
        postedAt = json.getLong("postedAt"),
        capturedAt = json.getLong("capturedAt"),
      )
    } catch (_: JSONException) {
      null
    }
}
