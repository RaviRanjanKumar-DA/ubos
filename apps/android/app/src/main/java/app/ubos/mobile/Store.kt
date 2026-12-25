package app.ubos.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Pairing details. The device token is encrypted with a key held in the Android Keystore. */
class Store(private val ctx: Context) {
    private val p = ctx.getSharedPreferences("ubos", Context.MODE_PRIVATE)
    private val alias = "ubos_device_token"

    var server: String get() = p.getString("server", "") ?: ""; set(v) = p.edit().putString("server", v).apply()
    var org: String get() = p.getString("org", "") ?: ""; set(v) = p.edit().putString("org", v).apply()
    var deviceId: String get() = p.getString("deviceId", "") ?: ""; set(v) = p.edit().putString("deviceId", v).apply()
    var userName: String get() = p.getString("userName", "") ?: ""; set(v) = p.edit().putString("userName", v).apply()
    var organization: String get() = p.getString("organization", "") ?: ""; set(v) = p.edit().putString("organization", v).apply()
    var userId: String get() = p.getString("userId", "") ?: ""; set(v) = p.edit().putString("userId", v).apply()
    var pairedAt: Long get() = p.getLong("pairedAt", 0); set(v) = p.edit().putLong("pairedAt", v).apply()
    /** Stays the same when the phone is paired again, so a call always keeps the same key and can never be counted twice. */
    val installId: String get() = p.getString("installId", null) ?: java.util.UUID.randomUUID().toString().also { p.edit().putString("installId", it).apply() }
    var lastSync: Long get() = p.getLong("lastSync", 0); set(v) = p.edit().putLong("lastSync", v).apply()
    /** The call just placed from the app, so it can be tied to the right lead. */
    var dialLead: String get() = p.getString("dialLead", "") ?: ""; set(v) = p.edit().putString("dialLead", v).apply()
    var dialNumber: String get() = p.getString("dialNumber", "") ?: ""; set(v) = p.edit().putString("dialNumber", v).apply()

    /** The folder in which this phone keeps its call recordings, chosen by the person ("" = found by itself). */
    var recFolder: String get() = p.getString("recFolder", "") ?: ""; set(v) = p.edit().putString("recFolder", v).apply()

    /** Sign-in screen: the number typed last time, and whether to stay signed in. */
    var phone: String get() = p.getString("phone", "") ?: ""; set(v) = p.edit().putString("phone", v).apply()
    var email: String get() = p.getString("email", "") ?: ""; set(v) = p.edit().putString("email", v).apply()
    var remember: Boolean get() = p.getBoolean("remember", true); set(v) = p.edit().putBoolean("remember", v).apply()
    /** Without "remember my login", the phone signs out by itself 12 hours after signing in (0 = stays signed in). */
    var signedInUntil: Long get() = p.getLong("signedInUntil", 0); set(v) = p.edit().putLong("signedInUntil", v).apply()
    fun expired(now: Long = System.currentTimeMillis()) = signedInUntil in 1 until now
    /** Google sign-in: the secret behind the challenge sent to the browser (proves this app started it). */
    var oauthVerifier: String get() = p.getString("oauthVerifier", "") ?: ""; set(v) = p.edit().putString("oauthVerifier", v).apply()

    /** Numbers UBOS was asked about: key → lead id ("" = not a customer). A "no" is asked again after 6 hours. */
    fun matches(now: Long): MutableMap<String, String> {
        val j = try { JSONObject(p.getString("matches", "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
        val out = HashMap<String, String>()
        for (k in j.keys()) { val e = j.getJSONObject(k); val fresh = now - e.optLong("at") < if (e.optString("lead").isEmpty()) 6 * 3_600_000L else 7 * 86_400_000L; if (fresh) out[k] = e.optString("lead") }
        return out
    }
    fun rememberMatches(found: Map<String, String?>, now: Long) {
        val j = try { JSONObject(p.getString("matches", "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
        found.forEach { (k, v) -> j.put(k, JSONObject().put("lead", v ?: "").put("at", now)) }
        // Keep the newest 2,000 answers.
        if (j.length() > 2000) { val keep = j.keys().asSequence().map { it to j.getJSONObject(it).optLong("at") }.sortedByDescending { it.second }.take(2000).map { it.first }.toSet(); j.keys().asSequence().toList().filter { it !in keep }.forEach { j.remove(it) } }
        p.edit().putString("matches", j.toString()).apply()
    }

    /** Auto-dialer: the leads to call in order, where it stands, and whether it waits for a call to finish. */
    var dialerIds: List<String>
        get() = (p.getString("dialerIds", "") ?: "").split(",").filter { it.isNotEmpty() }
        set(v) = p.edit().putString("dialerIds", v.joinToString(",")).apply()
    var dialerPos: Int get() = p.getInt("dialerPos", 0); set(v) = p.edit().putInt("dialerPos", v).apply()
    var dialerWaiting: Long get() = p.getLong("dialerWaiting", 0); set(v) = p.edit().putLong("dialerWaiting", v).apply()
    var dialerGapSec: Int get() = p.getInt("dialerGap", 5); set(v) = p.edit().putInt("dialerGap", v).apply()
    /** Follow-up reminders already planned (id@time), so a sync does not ring twice. */
    var planned: Set<String> get() = p.getStringSet("planned", emptySet()) ?: emptySet(); set(v) = p.edit().putStringSet("planned", v).apply()

    /** UBOS notifications already shown on this phone, and the moment from which they are shown (0 = not started). */
    var noticesSeen: Set<String> get() = p.getStringSet("noticesSeen", emptySet()) ?: emptySet(); set(v) = p.edit().putStringSet("noticesSeen", v).apply()
    var noticesFrom: Long get() = p.getLong("noticesFrom", 0); set(v) = p.edit().putLong("noticesFrom", v).apply()
    /** Push: Firebase settings from UBOS, whether UBOS has this phone's address, a changed address, the last try. */
    var pushConfig: String get() = p.getString("pushConfig", "") ?: ""; set(v) = p.edit().putString("pushConfig", v).apply()
    var pushReady: Boolean get() = p.getBoolean("pushReady", false); set(v) = p.edit().putBoolean("pushReady", v).apply()
    var pushChanged: Boolean get() = p.getBoolean("pushChanged", false); set(v) = p.edit().putBoolean("pushChanged", v).apply()
    var pushTried: Long get() = p.getLong("pushTried", 0); set(v) = p.edit().putLong("pushTried", v).apply()

    /** Changes when the person's roles change on the server; the menu is read again then. */
    var access: String get() = p.getString("access", "") ?: ""; set(v) = p.edit().putString("access", v).apply()
    /** The role no longer opens leads: nothing about them stays on the phone. */
    fun dropSales() { dialerIds = emptyList(); dialerPos = 0; dialLead = ""; dialNumber = ""; p.edit().remove("matches").apply(); ctx.filesDir.listFiles()?.filter { it.name.startsWith("last-stats") || it.name == "last-calls.json" }?.forEach { it.delete() } }

    /** The business line chosen in the menu (null = all), and the pages the person put on Home (null = the usual ones). */
    var workspaceId: String? get() = p.getString("workspaceId", null); set(v) = p.edit().putString("workspaceId", v).apply()
    var pins: List<String>? get() = p.getString("pins", null)?.split("\n")?.filter { it.isNotEmpty() }; set(v) = p.edit().putString("pins", v?.joinToString("\n")).apply()

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return g.generateKey()
    }

    private fun lock(v: ByteArray): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        return Base64.encodeToString(c.iv + c.doFinal(v), Base64.NO_WRAP)
    }
    private fun unlock(blob: String): ByteArray? = try {
        val raw = Base64.decode(blob, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        c.doFinal(raw, 12, raw.size - 12)
    } catch (_: Exception) { null }

    var token: String?
        get() = p.getString("token", null)?.let(::unlock)?.let { String(it) }
        set(v) { if (v == null) p.edit().remove("token").apply() else p.edit().putString("token", lock(v.toByteArray())).apply() }

    /** The key of the files below: made on this phone, kept locked with the Keystore key (which is too slow for whole files). */
    private fun fileKey(): ByteArray = synchronized(KEY_LOCK) {
        fileKey ?: (p.getString("fileKey", null)?.let(::unlock) ?: Vault.newKey().also { p.edit().putString("fileKey", lock(it)).apply() }).also { fileKey = it }
    }

    private val cache get() = File(ctx.filesDir, "sync.json")
    /** Written beside the old copy and then swapped, so a phone that dies half way never leaves a broken file. */
    @Synchronized
    fun saveSync(j: JSONObject) {
        val text = j.toString()
        val part = File(ctx.filesDir, "sync.json.part")
        val sealed = Vault.seal(text, fileKey())
        part.writeBytes(sealed)
        if (!part.renameTo(cache)) cache.writeBytes(sealed)
        latest = j; stamp = text.replace(j.optString("serverTime", "-"), "").hashCode()
    }
    /** What the last sync brought. Kept in memory: screens ask for it often, and reading it from the file takes time. */
    fun loadSync(): JSONObject? = latest ?: try { if (cache.exists()) Vault.open(cache.readBytes(), fileKey())?.let(::JSONObject)?.also { latest = it } else null } catch (_: Exception) { null }

    /** The last answer of a screen (my numbers, my calls), shown at once and when there is no connection. */
    fun keep(name: String, json: String) { runCatching { File(ctx.filesDir, "last-$name.json").writeBytes(Vault.seal(json, fileKey())) } }
    fun kept(name: String): String? = File(ctx.filesDir, "last-$name.json").let { f -> runCatching { if (f.exists()) Vault.open(f.readBytes(), fileKey()) else null }.getOrNull() }

    fun unpair() {
        signedInUntil = 0; token = null; deviceId = ""; lastSync = 0; dialLead = ""; dialNumber = ""; dialerIds = emptyList(); dialerPos = 0; dialerWaiting = 0; noticesFrom = 0; pushReady = false; pushTried = 0; p.edit().remove("noticesSeen").remove("matches").remove("planned").remove("workspaceId").remove("pins").remove("access").apply(); cache.delete(); latest = null; stamp = 0
        ctx.filesDir.listFiles()?.filter { it.name.startsWith("last-") }?.forEach { it.delete() }
        Web.forget()
    }

    companion object {
        private val KEY_LOCK = Any()
        @Volatile private var fileKey: ByteArray? = null
        @Volatile private var latest: JSONObject? = null
        /** Changes when a sync brought something new, so a screen is redrawn only then. */
        @Volatile var stamp = 0
            private set
    }
}
