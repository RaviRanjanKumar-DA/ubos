package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.InputType
import app.ubos.mobile.Ui.bottomBar
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.topBar
import org.json.JSONObject
import kotlin.concurrent.thread

/** Links this phone to one person, with the 6-digit code shown on the web under My Security. */
class PairActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val store = Store(this)
        val box = column(20)
        box.addView(label("In UBOS on your computer, open Calls, then My phone, and create a pairing code. Type it here.", 15f, Ui.muted).apply { setLineSpacing(0f, 1.15f) })
        val server = Field(this, "Server address", InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_CLASS_TEXT, text = store.server.ifEmpty { Api.LIVE })
        val org = Field(this, "Organization code", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, text = store.org)
        val code = Field(this, "6-digit pairing code", InputType.TYPE_CLASS_NUMBER)
        val err = label("", 14f, Ui.bad)
        box.addView(gap(server, 20)); box.addView(gap(org, 14)); box.addView(gap(code, 14)); box.addView(gap(err, 12))
        lateinit var go: Btn
        go = primary("Connect") {
            err.text = ""
            val s = server.value; val o = org.value.lowercase(); val c = code.value
            if (s.length < 10) { server.error("Enter the server address."); return@primary }
            if (o.length < 2) { org.error("Enter your organization code."); return@primary }
            if (c.length != 6) { code.error("Enter the 6 digits."); return@primary }
            go.busy = true
            thread {
                try {
                    val r = Api.json(s, "/mobile/v1/pair", "POST", null, JSONObject().put("org", o).put("code", c).put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".take(60)).put("platform", "android").put("appVersion", APP_VERSION))
                    val who = r.getJSONObject("user")
                    // Calls waiting from a previous person on this phone must not go out under the new person.
                    if (store.userId.isNotEmpty() && store.userId != who.getString("id")) Queue(this).clear()
                    store.server = s; store.org = o; store.deviceId = r.getString("deviceId"); store.token = r.getString("token")
                    store.userId = who.getString("id"); store.pairedAt = System.currentTimeMillis()
                    store.userName = who.getString("name"); store.organization = r.getString("organization")
                    SyncJob.schedule(this)
                    runOnUiThread { startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)); finish() }
                } catch (e: Exception) {
                    runOnUiThread { err.text = if (e is ApiError) e.message else "Could not reach the server. Check the address and your internet."; go.busy = false }
                }
            }
        }
        show(topBar("Connect this phone"), scroll(box), bottomBar(go))
    }
}
