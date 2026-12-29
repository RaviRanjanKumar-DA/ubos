package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import app.ubos.mobile.Ui.caption
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.rise
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.vertical
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import kotlin.concurrent.thread

/**
 * Sign in: mobile number with a code on WhatsApp or SMS, Google, or email (code or password), with "remember my
 * login". Every way ends the same: the app gets its own device token, so calls keep syncing without a web session.
 * A 6-digit pairing code from the website still works ("Have a pairing code?").
 */
class LoginActivity : Activity() {
    private lateinit var store: Store
    private lateinit var sheet: LinearLayout
    private lateinit var err: TextView
    private var methods: Set<String>? = null
    private var org = ""
    private var server = ""
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this)
        if (store.token != null && !store.expired()) { open(); return }
        org = store.org
        server = store.server.ifEmpty { Api.LIVE }
        // Brand area on top, the sign-in sheet below.
        val hero = vertical().apply {
            gravity = Gravity.CENTER
            background = Waves(this@LoginActivity)
            setPadding(dp(20), dp(16), dp(20), dp(40))
        }
        val head = vertical().apply { gravity = Gravity.CENTER }
        val mark = icon(R.drawable.ic_mark, null).apply { background = round(0x1FFFFFFF, 18); setPadding(dp(10), dp(12), dp(10), dp(8)) }
        head.addView(mark, LinearLayout.LayoutParams(dp(60), dp(60)))
        val name = label("UBOS", 26f, Color.WHITE, true).apply { gravity = Gravity.CENTER; letterSpacing = 0.06f }
        head.addView(name, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8) })
        hero.addView(head)
        val line = label("Your whole business, in your pocket", 15f, Color.parseColor("#D5E8E1")).apply { gravity = Gravity.CENTER }
        hero.addView(gap(line, 2))
        // What UBOS brings together. Each person sees only the parts their admin gave them.
        val parts = listOf("Sales" to R.drawable.ic_trending_up, "Calls" to R.drawable.ic_call, "Accounts" to R.drawable.ic_receipt_long, "Team" to R.drawable.ic_people)
        val strip = row().apply {
            parts.forEachIndexed { i, (name, pic) ->
                addView(vertical().apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    addView(icon(pic, Color.WHITE).apply { background = round(0x24FFFFFF, 16, 0x2EFFFFFF); setPadding(dp(12), dp(12), dp(12), dp(12)) }, LinearLayout.LayoutParams(dp(46), dp(46)))
                    addView(caption(name, 12f, Ui.pale).apply { setPadding(0, dp(6), 0, 0) })
                    rise(i + 1)
                }, LinearLayout.LayoutParams(0, -2, 1f))
            }
        }
        hero.addView(gap(strip, 18))
        sheet = vertical().apply {
            background = GradientDrawable().apply { setColor(Color.WHITE); val r = dp(24).toFloat(); cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f) }
            setPadding(dp(20), dp(20), dp(20), dp(8))
        }
        val root = vertical().apply { setBackgroundColor(Color.WHITE); addView(hero, LinearLayout.LayoutParams(-1, -2, 1f)); addView(sheet, LinearLayout.LayoutParams(-1, -2).apply { topMargin = -dp(24) }) }
        err = label("", 14f, Ui.bad).apply { background = round(Ui.badBg, 12); setPadding(dp(14), dp(12), dp(14), dp(12)); visibility = View.GONE }
        val page = scroll(root).apply { setBackgroundColor(Color.WHITE) }
        show(row().apply { background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Ui.glow, Ui.brandDeep)) }, page, darkTop = true)
        if (!handleReturn(intent)) start()
        fit(page, root, listOf(
            { strip.visibility = View.GONE },
            {
                head.orientation = LinearLayout.HORIZONTAL
                mark.setPadding(dp(8), dp(9), dp(8), dp(7)); mark.layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
                name.layoutParams = LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(12) }
                hero.setPadding(dp(20), dp(8), dp(20), dp(34))
            },
            { line.visibility = View.GONE },
        ))
    }

    /** The whole login shows without scrolling: before it is first drawn, the green top gives up as much as is missing. */
    private fun fit(page: android.widget.ScrollView, content: View, smaller: List<() -> Unit>) {
        val steps = smaller.iterator()
        page.viewTreeObserver.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                val fits = content.height <= page.height - page.paddingTop - page.paddingBottom
                if (fits || !steps.hasNext()) { page.viewTreeObserver.removeOnPreDrawListener(this); return true }
                steps.next()()
                return false
            }
        })
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); handleReturn(i) }

    /** A new step: its title, what to do, and a place for what went wrong. */
    private fun reset(title: String, text: String? = null) {
        handler.removeCallbacksAndMessages(null)
        sheet.removeAllViews()
        sheet.addView(label(title, 24f, Ui.ink, true))
        if (text != null) sheet.addView(gap(label(text, 15f, Ui.muted).apply { setLineSpacing(0f, 1.15f) }, 4))
        say("")
        sheet.addView(gap(err, 14))
    }

    private fun say(s: String) { err.text = s; err.visibility = if (s.isEmpty()) View.GONE else View.VISIBLE }

    private fun codeField() = Field(this, "6-digit code", InputType.TYPE_CLASS_NUMBER, "••••••").apply {
        edit.textSize = 24f; edit.letterSpacing = 0.35f; edit.filters = arrayOf(android.text.InputFilter.LengthFilter(6))
        edit.postDelayed({ focus() }, 250)
    }

    // ── Step 1: organization, number, buttons ──

    private fun start() {
        reset("Log in", "Use the number or email your admin added.")
        // Organization (and server) first; remembered after the first sign-in.
        val orgBox = Field(this, "Organization code", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, "For example: mycompany", text = org)
        val serverBox = Field(this, "Server address", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, text = server).apply { visibility = if (server.length < 10) View.VISIBLE else View.GONE }
        sheet.addView(gap(orgBox, 12))
        sheet.addView(gap(serverBox, 14))
        orgBox.left = { loadMethods(orgBox.value, serverBox.value) }
        val phone = Field(this, "Mobile number", InputType.TYPE_CLASS_PHONE, "10-digit number", prefix = "+91", text = store.phone)
        sheet.addView(gap(phone, 12))
        val remember = CheckBox(this).apply { text = "Keep me logged in on this phone"; textSize = 15f; isChecked = store.remember; setTextColor(Ui.ink); minHeight = dp(48); setPadding(dp(6), 0, 0, 0) }
        sheet.addView(gap(remember, 2))

        fun ready(): Boolean {
            org = orgBox.value.lowercase(); server = serverBox.value
            store.remember = remember.isChecked
            if (server.length < 10) { serverBox.visibility = View.VISIBLE; serverBox.error("Enter the server address."); return false }
            if (org.length < 2) { orgBox.error("Enter your organization code. Your admin can tell you."); orgBox.focus(); return false }
            return true
        }
        fun sendCode(b: Btn, channel: String) {
            if (!ready()) return
            val digits = phone.value.filter { it.isDigit() }.let { if (it.length == 12 && it.startsWith("91")) it.drop(2) else it.trimStart('0') }
            if (digits.length != 10) { phone.error("Enter your 10-digit mobile number."); phone.focus(); return }
            if (methods != null && "${channel}_code" !in methods!!) { say("${if (channel == "whatsapp") "WhatsApp" else "SMS"} codes are not switched on for your organization. Try another way."); return }
            store.phone = digits
            busy(b) { Api.web(server, org, "/api/v1/auth/$channel-code/request", "POST", null, JSONObject().put("mobile", "+91$digits")) }.then { codeStep("+91$digits", channel) }
        }
        lateinit var wa: Btn
        wa = Btn(this, "Get code on WhatsApp", R.drawable.ic_chat, Color.WHITE, Ui.wa, null) { sendCode(wa, "whatsapp") }
        sheet.addView(gap(wa, 4))

        val or = row()
        or.addView(divider(), LinearLayout.LayoutParams(0, dp(1), 1f)); or.addView(label("or use", 14f, Ui.muted).apply { setPadding(dp(12), 0, dp(12), 0) }); or.addView(divider(), LinearLayout.LayoutParams(0, dp(1), 1f))
        sheet.addView(gap(or, 12))
        val more = row()
        fun way(icon: Int, tint: Int?, name: String, desc: String, click: () -> Unit) = row().apply {
            gravity = Gravity.CENTER; minimumHeight = dp(48); background = pressable(Color.WHITE, 12, Ui.fieldLine); contentDescription = desc; setOnClickListener { click() }
            addView(icon(icon, tint), LinearLayout.LayoutParams(dp(20), dp(20)).apply { rightMargin = dp(8) }); addView(label(name, 15f, Ui.ink, true))
        }
        lateinit var sms: Btn
        sms = Btn(this, "SMS", R.drawable.ic_sms, Ui.ink, Color.WHITE, Ui.fieldLine) { sendCode(sms, "sms") }.apply { contentDescription = "Get code by SMS" }
        more.addView(sms, LinearLayout.LayoutParams(0, -2, 1f))
        more.addView(way(R.drawable.ic_google, null, "Google", "Continue with Google") { if (ready()) google() }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(10) })
        more.addView(way(R.drawable.ic_mail, Ui.ink, "Email", "Log in with email") { if (ready()) emailStep() }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(10) })
        sheet.addView(gap(more, 12))
        sheet.addView(gap(quiet("Have a pairing code from the website?") { startActivity(Intent(this, PairActivity::class.java)) }, 4))
        if (serverBox.visibility == View.GONE) sheet.addView(label("Server: " + server.removePrefix("https://").removePrefix("http://") + " · Change", 13f, Ui.muted).apply { gravity = Gravity.CENTER; minHeight = dp(36); setOnClickListener { serverBox.visibility = View.VISIBLE; visibility = View.GONE; serverBox.focus() } })
        if (org.isNotEmpty() && server.length >= 10) loadMethods(org, server)
    }

    /** Which ways this organization allows; used to explain a switched-off method instead of failing later. */
    private fun loadMethods(o: String, s: String) {
        val orgCode = o.trim().lowercase()
        if (orgCode.length < 2 || s.trim().length < 10) return
        thread {
            val m = runCatching { Api.web(s.trim(), orgCode, "/api/v1/auth/methods", "GET").optJSONArray("methods").strings().toSet() }.getOrNull()
            runOnUiThread { methods = m }
        }
    }

    // ── Step 2: the code ──

    private fun codeStep(mobile: String, channel: String) {
        reset("Enter the code", "We sent a 6-digit code to $mobile ${if (channel == "whatsapp") "on WhatsApp" else "by SMS"}.")
        lateinit var resend: Btn
        verify("Verify and log in", { c -> Api.web(server, org, "/api/v1/auth/$channel-code/verify", "POST", null, JSONObject().put("mobile", mobile).put("code", c)) })
        var left = 30
        val tick = object : Runnable { override fun run() { resend.isEnabled = left <= 0; if (left > 0) { resend.text = "Resend code in ${left}s"; left--; handler.postDelayed(this, 1000) } else resend.text = "Resend code" } }
        resend = quiet("Resend code") { busy(resend) { Api.web(server, org, "/api/v1/auth/$channel-code/request", "POST", null, JSONObject().put("mobile", mobile)) }.then { left = 30; handler.post(tick); toast("Code sent again") } }
        handler.post(tick)
        sheet.addView(gap(resend, 8))
        sheet.addView(quiet("Change number", fg = Ui.muted) { start() })
    }

    /** The box for a code. It sends itself when the sixth digit is typed. */
    private fun verify(name: String, check: (String) -> JSONObject) {
        val code = codeField()
        sheet.addView(gap(code, 18))
        lateinit var go: Btn
        go = primary(name) {
            val c = code.value
            if (c.length != 6) { code.error("Enter the 6 digits."); return@primary }
            busy(go) { check(c) }.then { signedIn(it) }
        }
        sheet.addView(gap(go, 16))
        code.edit.changed { if (it.length == 6 && !go.busy) go.performClick() }
    }

    // ── Email: a code by email, or a password ──

    private fun emailStep() {
        reset("Log in with email")
        val email = Field(this, "Email, username or mobile", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, text = store.email)
        val hidden = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        val password = Field(this, "Password", hidden)
        password.trailing(quiet("Show", fg = Ui.muted) {}.apply { setOnClickListener { val show = text == "Show"; text = if (show) "Hide" else "Show"; password.edit.inputType = if (show) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD else hidden; password.edit.setSelection(password.edit.text.length) } }, 72)
        sheet.addView(gap(email, 18)); sheet.addView(gap(password, 14))
        lateinit var go: Btn
        go = primary("Log in") {
            val id = email.value; val pw = password.edit.text.toString()
            if (id.isEmpty()) { email.error("Enter your email, username or mobile number."); return@primary }
            if (pw.isEmpty()) { password.error("Enter your password, or get a code by email."); return@primary }
            store.email = id
            busy(go) { Api.web(server, org, "/api/v1/auth/login", "POST", null, JSONObject().put("identifier", id).put("password", pw)) }.then { signedIn(it) }
        }
        sheet.addView(gap(go, 18))
        lateinit var mail: Btn
        mail = outline("Email me a code instead", R.drawable.ic_mail) {
            val id = email.value
            if (!id.contains("@")) { email.error("Enter your email address to get a code."); return@outline }
            store.email = id
            busy(mail) { Api.web(server, org, "/api/v1/auth/email-code/request", "POST", null, JSONObject().put("email", id)) }.then { emailCodeStep(id) }
        }
        sheet.addView(gap(mail, 10))
        sheet.addView(gap(quiet("Back", fg = Ui.muted) { start() }, 8))
    }

    private fun emailCodeStep(email: String) {
        reset("Check your email", "We sent a 6-digit code to $email.")
        verify("Verify and log in", { c -> Api.web(server, org, "/api/v1/auth/email-code/verify", "POST", null, JSONObject().put("email", email).put("code", c)) })
        sheet.addView(gap(quiet("Back", fg = Ui.muted) { emailStep() }, 8))
    }

    // ── Google: in the browser, back to the app with a one-time token only this app can redeem ──

    private fun google() {
        if (methods != null && "google" !in methods!!) { say("Google sign-in is not switched on for your organization."); return }
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val verifier = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val challenge = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        store.oauthVerifier = verifier; store.server = server; store.org = org
        val url = server.trimEnd('/') + "/oauth/google/start?tenant=" + Uri.encode(org) + "&app=" + challenge
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) { say("No browser found on this phone.") }
    }

    /** ubos://login#token=…  |  #mfa=…  |  #error=… */
    private fun handleReturn(i: Intent?): Boolean {
        val data = i?.data ?: return false
        if (data.scheme != "ubos" || data.host != "login") return false
        if (org.isEmpty()) org = store.org
        if (server.length < 10) server = store.server
        val f = Uri.parse("x://x?" + (data.encodedFragment ?: ""))
        val verifier = store.oauthVerifier
        store.oauthVerifier = ""
        when {
            f.getQueryParameter("token") != null && verifier.isNotEmpty() -> {
                start()
                busy { Api.json(server, "/mobile/v1/pair/app", "POST", null, deviceBody().put("token", f.getQueryParameter("token")).put("verifier", verifier)) }.then { saveDevice(it) }
            }
            f.getQueryParameter("mfa") != null -> mfaStep(f.getQueryParameter("mfa")!!)
            else -> { start(); say(googleError(f.getQueryParameter("error"))) }
        }
        return true
    }

    private fun googleError(code: String?) = when (code) {
        "NO_ACCOUNT" -> "No UBOS user has this Google email. Ask your admin to add you with this email."
        "PROVIDER_NOT_CONFIGURED" -> "Google sign-in is not set up on this server yet."
        "LOGIN_METHOD_DISABLED" -> "Google sign-in is switched off for your organization."
        "TENANT_NOT_FOUND" -> "Organization code not found."
        "OAUTH_CANCELLED" -> "Google sign-in was cancelled."
        null -> "Google sign-in did not finish. Please try again."
        else -> "Google sign-in failed ($code). Please try again."
    }

    // ── After the first factor ──

    private fun signedIn(r: JSONObject) {
        if (r.optBoolean("mfaRequired")) { mfaStep(r.getString("mfaToken")); return }
        pairWith(r.getString("accessToken"))
    }

    private fun mfaStep(mfaToken: String) {
        reset("Two-step verification", "Enter the 6-digit code from your authenticator app.")
        verify("Verify", { c -> Api.web(server, org, "/api/v1/auth/2fa/verify", "POST", null, JSONObject().put("mfaToken", mfaToken).put("code", c)) })
        sheet.addView(gap(quiet("Back", fg = Ui.muted) { start() }, 8))
    }

    /** Signed in on the website's API: get a pairing code, pair this phone, then end that web session. */
    private fun pairWith(accessToken: String) {
        busy {
            val pc = Api.web(server, org, "/api/v1/devices/pair-code", "POST", accessToken, JSONObject())
            val r = Api.json(server, "/mobile/v1/pair", "POST", null, deviceBody().put("org", org).put("code", pc.getString("code")))
            runCatching { Api.web(server, org, "/api/v1/auth/logout", "POST", accessToken, JSONObject()) }
            r
        }.then { saveDevice(it) }
    }

    private fun deviceBody() = JSONObject().put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".take(60)).put("platform", "android").put("appVersion", APP_VERSION)

    private fun saveDevice(r: JSONObject) {
        val who = r.getJSONObject("user")
        // Calls waiting from a previous person on this phone must not go out under the new person.
        if (store.userId.isNotEmpty() && store.userId != who.getString("id")) Queue(this).clear()
        store.server = server; store.org = org; store.deviceId = r.getString("deviceId"); store.token = r.getString("token")
        store.userId = who.getString("id"); store.pairedAt = System.currentTimeMillis()
        store.userName = who.getString("name"); store.organization = r.getString("organization")
        store.signedInUntil = if (store.remember) 0 else System.currentTimeMillis() + 12 * 3_600_000L
        SyncJob.schedule(this)
        open()
    }

    private fun open() { startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)); finish() }

    // ── Small async helper with friendly errors ──

    inner class Pending<T>(private val button: Btn?, private val job: () -> T) {
        fun then(ok: (T) -> Unit) {
            say("")
            button?.busy = true
            setEnabled(sheet, false)
            thread {
                val r = try { Result.success(job()) } catch (e: Exception) { Result.failure(e) }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    setEnabled(sheet, true)
                    button?.busy = false
                    r.fold(ok) { e -> say(friendly(e)) }
                }
            }
        }
    }
    private fun <T> busy(button: Btn? = null, job: () -> T) = Pending(button, job)

    private fun setEnabled(v: View, on: Boolean) { v.isEnabled = on; if (v is android.view.ViewGroup) for (i in 0 until v.childCount) setEnabled(v.getChildAt(i), on) }

    private fun friendly(e: Throwable) = when {
        e is ApiError && e.code == "TENANT_NOT_FOUND" -> "Organization code not found."
        e is ApiError && e.code == "PLAN_UPGRADE_REQUIRED" -> "Your organization's plan does not include the phone app (SIM calling)."
        e is ApiError && e.code == "PASSWORD_CHANGE_REQUIRED" -> "Change your password on the website first, then log in here."
        e is ApiError -> e.message ?: "Something went wrong"
        else -> "Could not reach the server. Check the address and your internet."
    }
}
