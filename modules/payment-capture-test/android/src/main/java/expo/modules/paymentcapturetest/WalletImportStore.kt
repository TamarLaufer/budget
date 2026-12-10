package expo.modules.paymentcapturetest

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Wallet import settings and captured Wallet payments, in app-private SharedPreferences.
 *
 * Each event is a payment candidate: the raw capture plus state that JS maintains. Status is
 * "pending" (awaiting the user's approval; also after a failed approval attempt), "imported"
 * (approved and saved as an expense, with its transaction id) or "rejected". Pending events are
 * never evicted; decided ones beyond [MAX_FINISHED] are. Import ids seen recently are remembered
 * separately, so a redelivered notification is stored, and prompts, once, even after its event
 * was evicted.
 */
internal object WalletImportStore {
  private const val PREFS = "spendo_wallet_import"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_CATEGORY_ID = "categoryId"
  private const val KEY_HOUSEHOLD_ID = "householdId"
  private const val KEY_EVENTS = "events"
  private const val KEY_SEEN_IDS = "seenIds"
  private const val MAX_FINISHED = 50
  private const val MAX_SEEN_IDS = 500
  private const val TAG = "SpendoWalletImport"

  private val FINISHED = setOf("imported", "rejected")
  /** Fields JS may set through [update]; the raw capture is never rewritten. */
  private val STATE_FIELDS = setOf("status", "transactionId", "error", "attempts")

  private val lock = Any()

  fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false)

  fun settings(context: Context): Map<String, Any?> {
    val p = prefs(context)
    return mapOf(
      "enabled" to p.getBoolean(KEY_ENABLED, false),
      "categoryId" to p.getString(KEY_CATEGORY_ID, null),
      "householdId" to p.getString(KEY_HOUSEHOLD_ID, null),
    )
  }

  fun saveSettings(context: Context, enabled: Boolean, categoryId: String?, householdId: String?) {
    prefs(context).edit()
      .putBoolean(KEY_ENABLED, enabled)
      .putString(KEY_CATEGORY_ID, categoryId)
      .putString(KEY_HOUSEHOLD_ID, householdId)
      .commit()
    SyntheticPaymentStore.notifyChanged()
  }

  /** Stores a new capture unless its import id was already seen. True when stored. */
  fun add(context: Context, capture: WalletCapturedNotification): Boolean {
    synchronized(lock) {
      val seen = readStrings(context, KEY_SEEN_IDS)
      val events = readEvents(context)
      if (capture.importId in seen || events.any { it.optString("importId") == capture.importId }) return false
      val event = JSONObject()
        .put("importId", capture.importId)
        .put("sourcePackage", capture.sourcePackage)
        .put("channelId", capture.channelId)
        .put("title", capture.title ?: JSONObject.NULL)
        .put("text", capture.text ?: JSONObject.NULL)
        .put("bigText", capture.bigText ?: JSONObject.NULL)
        .put("occurredAt", capture.occurredAt)
        .put("capturedAt", capture.capturedAt)
        .put("status", "pending")
        .put("attempts", 0)
      write(context, listOf(event) + events, listOf(capture.importId) + seen)
    }
    SyntheticPaymentStore.notifyChanged()
    return true
  }

  fun list(context: Context): List<Map<String, Any?>> = synchronized(lock) { readEvents(context).map(::toMap) }

  /** Applies JS-maintained state to one event. False when the event does not exist. */
  fun update(context: Context, importId: String, changes: Map<String, Any?>): Boolean {
    synchronized(lock) {
      val events = readEvents(context)
      val event = events.firstOrNull { it.optString("importId") == importId } ?: return false
      changes.filterKeys { it in STATE_FIELDS }.forEach { (key, value) -> event.put(key, value ?: JSONObject.NULL) }
      write(context, events, readStrings(context, KEY_SEEN_IDS))
    }
    SyntheticPaymentStore.notifyChanged()
    return true
  }

  private fun write(context: Context, events: List<JSONObject>, seenIds: List<String>) {
    val waiting = events.filter { it.optString("status") !in FINISHED }
    val finished = events.filter { it.optString("status") in FINISHED }.take(MAX_FINISHED)
    val kept = events.filter { it in waiting || it in finished }
    prefs(context).edit()
      .putString(KEY_EVENTS, JSONArray(kept).toString())
      .putString(KEY_SEEN_IDS, JSONArray(seenIds.distinct().take(MAX_SEEN_IDS)).toString())
      .commit()
  }

  private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun readEvents(context: Context): List<JSONObject> {
    val array = readArray(context, KEY_EVENTS) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
  }

  private fun readStrings(context: Context, key: String): List<String> {
    val array = readArray(context, key) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optString(it).takeIf(String::isNotEmpty) }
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

  private fun toMap(json: JSONObject): Map<String, Any?> =
    json.keys().asSequence().associateWith { key ->
      when (val value = json.opt(key)) {
        JSONObject.NULL -> null
        is Long -> value.toDouble()
        is Int -> value.toDouble()
        else -> value
      }
    }
}
