package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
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
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.input
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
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

    private val waGreen = Color.parseColor("#25D366")

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this)
        if (store.token != null && !store.expired()) { open(); return }
        org = store.org
        server = store.server.ifEmpty { if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) "http://10.0.2.2:4100" else "https://" }
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // Brand area on top, the sign-in sheet below (like the reference design).
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#2A1775"), Ui.brand))
            setPadding(dp(24), dp(48), dp(24), dp(56))
        }
        hero.addView(label("U", 30f, Color.WHITE, true).apply { gravity = Gravity.CENTER; background = round(Color.parseColor("#33FFFFFF"), 18) }, LinearLayout.LayoutParams(dp(64), dp(64)))
        hero.addView(gap(label("UBOS", 28f, Color.WHITE, true).apply { gravity = Gravity.CENTER; letterSpacing = 0.08f }, 12))
        hero.addView(gap(label("Leads, calls and follow-ups in one place", 14f, Color.parseColor("#DDD5FF")).apply { gravity = Gravity.CENTER }, 4))
        root.addView(hero)
        sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply { setColor(Color.WHITE); cornerRadii = floatArrayOf(dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), 0f, 0f, 0f, 0f) }
            setPadding(dp(22), dp(10), dp(22), dp(24))
        }
        root.addView(sheet, LinearLayout.LayoutParams(-1, -2).apply { topMargin = -dp(24) })
        err = label("", 14f, Ui.bad).apply { gravity = Gravity.CENTER }
        show(ScrollView(this).apply { isFillViewport = true; addView(root); setBackgroundColor(Color.WHITE) })
        if (!handleReturn(intent)) start()
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); handleReturn(i) }

    private fun handle() = View(this).apply { background = round(Ui.line, 3) }

    private fun reset(title: String) {
        sheet.removeAllViews()
        sheet.addView(handle(), LinearLayout.LayoutParams(dp(48), dp(5)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(14) })
        sheet.addView(label(title, 22f, Ui.ink, true).apply { gravity = Gravity.CENTER })
        err.text = ""
    }

    private fun big(text: String, fill: Int, click: () -> Unit) = Button(this).apply {
        this.text = text; isAllCaps = false; setTextColor(Color.WHITE); typeface = Typeface.DEFAULT_BOLD; textSize = 16f
        background = round(fill, 28); stateListAnimator = null; minHeight = dp(54); setOnClickListener { click() }
    }

    private fun circle(text: String, color: Int, desc: String, click: () -> Unit) = label(text, 22f, color, true).apply {
        gravity = Gravity.CENTER; background = round(Color.WHITE, 30, Ui.line); contentDescription = desc; setOnClickListener { click() }
    }

    // ── Step 1: organization, number, buttons ──

    private fun start() {
        reset("Log in")
        // Organization (and server) first; remembered after the first sign-in.
        val orgBox = input("Organization code", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS).apply { setText(org) }
        val serverBox = input("Server address", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI).apply { setText(server) }
        val serverRow = gap(serverBox, 8).apply { visibility = if (server.length < 10) View.VISIBLE else View.GONE }
        sheet.addView(gap(orgBox, 18))
        sheet.addView(serverRow)
        if (serverRow.visibility == View.GONE) sheet.addView(label("Server: " + server.removePrefix("https://").removePrefix("http://") + "  ·  change", 12f, Ui.muted).apply { setPadding(dp(4), dp(6), 0, 0); setOnClickListener { serverRow.visibility = View.VISIBLE; visibility = View.GONE } })
        orgBox.setOnFocusChangeListener { _, has -> if (!has) loadMethods(orgBox.text.toString(), serverBox.text.toString()) }

        // +91 and the mobile number
        val phoneRow = row().apply { background = round(Color.WHITE, 28, Color.parseColor("#D6D2E4")); setPadding(dp(18), 0, dp(12), 0) }
        phoneRow.addView(label("+91", 17f, Ui.ink, true).apply { setPadding(0, 0, dp(12), 0) })
        val phone = EditText(this).apply { hint = "Enter phone number"; inputType = InputType.TYPE_CLASS_PHONE; background = null; textSize = 17f; setTextColor(Ui.ink); setHintTextColor(Ui.muted); setText(store.phone) }
        phoneRow.addView(phone, LinearLayout.LayoutParams(0, dp(56), 1f))
        sheet.addView(gap(phoneRow, 14))
        val remember = CheckBox(this).apply { text = "Remember my login for faster sign-in"; isChecked = store.remember; setTextColor(Ui.muted) }
        sheet.addView(gap(remember, 8).apply { (layoutParams as LinearLayout.LayoutParams).gravity = Gravity.CENTER_HORIZONTAL })

        fun ready(): Boolean {
            org = orgBox.text.toString().trim().lowercase(); server = serverBox.text.toString().trim()
            store.remember = remember.isChecked
            if (server.length < 10) { err.text = "Enter the server address."; serverRow.visibility = View.VISIBLE; return false }
            if (org.length < 2) { err.text = "Enter your organization code."; return false }
            return true
        }
        fun sendCode(channel: String) {
            if (!ready()) return
            val digits = phone.text.toString().filter { it.isDigit() }.let { if (it.length == 12 && it.startsWith("91")) it.drop(2) else it.trimStart('0') }
            if (digits.length != 10) { err.text = "Enter your 10-digit mobile number."; return }
            if (methods != null && "${channel}_code" !in methods!!) { err.text = "${if (channel == "whatsapp") "WhatsApp" else "SMS"} codes are not switched on for your organization. Try another way."; return }
            store.phone = digits
            busy { Api.web(server, org, "/api/v1/auth/phone-code/request", "POST", null, JSONObject().put("mobile", "+91$digits").put("channel", channel)) }.then { codeStep("+91$digits", channel) }
        }
        sheet.addView(gap(big("Login via WhatsApp", waGreen) { sendCode("whatsapp") }, 18))
        sheet.addView(gap(big("Login via SMS", Ui.brand) { sendCode("sms") }, 12))

        val icons = row().apply { gravity = Gravity.CENTER }
        icons.addView(circle("G", Color.parseColor("#4285F4"), "Continue with Google") { if (ready()) google() }, LinearLayout.LayoutParams(dp(60), dp(60)))
        icons.addView(circle("✉", Ui.ink, "Log in with email") { if (ready()) emailStep() }, LinearLayout.LayoutParams(dp(60), dp(60)).apply { leftMargin = dp(20) })
        sheet.addView(gap(icons, 20))
        sheet.addView(gap(err, 12))
        sheet.addView(gap(label("Have a pairing code from the website?", 13f, Ui.brand, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(8), 0, dp(8)); setOnClickListener { startActivity(Intent(this@LoginActivity, PairActivity::class.java)) } }, 8))
        sheet.addView(gap(label("Your admin adds you to UBOS. Use the mobile number or email saved on your UBOS profile.", 12f, Ui.muted).apply { gravity = Gravity.CENTER }, 4))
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
        reset("Enter the code")
        sheet.addView(gap(label("We sent a 6-digit code to $mobile on ${if (channel == "whatsapp") "WhatsApp" else "SMS"}.", 14f, Ui.muted).apply { gravity = Gravity.CENTER }, 6))
        val code = input("6-digit code", InputType.TYPE_CLASS_NUMBER).apply { textSize = 22f; gravity = Gravity.CENTER; letterSpacing = 0.3f }
        sheet.addView(gap(code, 18))
        sheet.addView(gap(big("Verify and log in", if (channel == "whatsapp") waGreen else Ui.brand) {
            val c = code.text.toString().trim()
            if (c.length != 6) { err.text = "Enter the 6 digits."; return@big }
            busy { Api.web(server, org, "/api/v1/auth/phone-code/verify", "POST", null, JSONObject().put("mobile", mobile).put("code", c)) }.then { signedIn(it) }
        }, 14))
        val resend = label("", 14f, Ui.brand, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(4)) }
        var left = 30
        val tick = object : Runnable { override fun run() { if (left > 0) { resend.text = "Resend code in ${left}s"; resend.setTextColor(Ui.muted); left--; handler.postDelayed(this, 1000) } else { resend.text = "Resend code"; resend.setTextColor(Ui.brand) } } }
        resend.setOnClickListener { if (left <= 0) busy { Api.web(server, org, "/api/v1/auth/phone-code/request", "POST", null, JSONObject().put("mobile", mobile).put("channel", channel)) }.then { left = 30; handler.post(tick); toast("Code sent again") } }
        handler.post(tick)
        sheet.addView(resend)
        sheet.addView(label("Change number", 14f, Ui.muted).apply { gravity = Gravity.CENTER; setPadding(0, dp(8), 0, dp(8)); setOnClickListener { handler.removeCallbacksAndMessages(null); start() } })
        sheet.addView(gap(err, 8))
        code.requestFocus()
    }

    // ── Email: a code by email, or a password ──

    private fun emailStep() {
        reset("Log in with email")
        val email = input("Email, username or mobile", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS).apply { setText(store.email) }
        val password = input("Password", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        sheet.addView(gap(email, 18)); sheet.addView(gap(password, 10))
        sheet.addView(gap(big("Log in", Ui.brand) {
            val id = email.text.toString().trim(); val pw = password.text.toString()
            if (id.isEmpty() || pw.isEmpty()) { err.text = "Enter your email and password, or get a code by email."; return@big }
            store.email = id
            busy { Api.web(server, org, "/api/v1/auth/login", "POST", null, JSONObject().put("identifier", id).put("password", pw)) }.then { signedIn(it) }
        }, 16))
        sheet.addView(gap(outline("Email me a code instead") {
            val id = email.text.toString().trim()
            if (!id.contains("@")) { err.text = "Enter your email address to get a code."; return@outline }
            store.email = id
            busy { Api.web(server, org, "/api/v1/auth/email-code/request", "POST", null, JSONObject().put("email", id)) }.then { emailCodeStep(id) }
        }, 10))
        sheet.addView(label("Back", 14f, Ui.muted).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(8)); setOnClickListener { start() } })
        sheet.addView(gap(err, 8))
    }

    private fun emailCodeStep(email: String) {
        reset("Check your email")
        sheet.addView(gap(label("We sent a 6-digit code to $email.", 14f, Ui.muted).apply { gravity = Gravity.CENTER }, 6))
        val code = input("6-digit code", InputType.TYPE_CLASS_NUMBER).apply { textSize = 22f; gravity = Gravity.CENTER; letterSpacing = 0.3f }
        sheet.addView(gap(code, 18))
        sheet.addView(gap(big("Verify and log in", Ui.brand) {
            val c = code.text.toString().trim()
            if (c.length != 6) { err.text = "Enter the 6 digits."; return@big }
            busy { Api.web(server, org, "/api/v1/auth/email-code/verify", "POST", null, JSONObject().put("email", email).put("code", c)) }.then { signedIn(it) }
        }, 14))
        sheet.addView(label("Back", 14f, Ui.muted).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(8)); setOnClickListener { emailStep() } })
        sheet.addView(gap(err, 8))
    }

    // ── Google: in the browser, back to the app with a one-time token only this app can redeem ──

    private fun google() {
        if (methods != null && "google" !in methods!!) { err.text = "Google sign-in is not switched on for your organization."; return }
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val verifier = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val challenge = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        store.oauthVerifier = verifier; store.server = server; store.org = org
        val url = server.trimEnd('/') + "/oauth/google/start?tenant=" + Uri.encode(org) + "&app=" + challenge
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) { err.text = "No browser found on this phone." }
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
                start(); err.text = ""
                busy { Api.json(server, "/mobile/v1/pair/app", "POST", null, deviceBody().put("token", f.getQueryParameter("token")).put("verifier", verifier)) }.then { saveDevice(it) }
            }
            f.getQueryParameter("mfa") != null -> mfaStep(f.getQueryParameter("mfa")!!)
            else -> { start(); err.text = googleError(f.getQueryParameter("error")) }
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
        reset("Two-step verification")
        sheet.addView(gap(label("Enter the 6-digit code from your authenticator app.", 14f, Ui.muted).apply { gravity = Gravity.CENTER }, 6))
        val code = input("6-digit code", InputType.TYPE_CLASS_NUMBER).apply { textSize = 22f; gravity = Gravity.CENTER; letterSpacing = 0.3f }
        sheet.addView(gap(code, 18))
        sheet.addView(gap(big("Verify", Ui.brand) {
            busy { Api.web(server, org, "/api/v1/auth/2fa/verify", "POST", null, JSONObject().put("mfaToken", mfaToken).put("code", code.text.toString().trim())) }.then { signedIn(it) }
        }, 14))
        sheet.addView(gap(err, 8))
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

    inner class Pending<T>(private val job: () -> T) {
        fun then(ok: (T) -> Unit) {
            err.text = ""
            setEnabled(sheet, false)
            thread {
                val r = try { Result.success(job()) } catch (e: Exception) { Result.failure(e) }
                runOnUiThread {
                    if (isFinishing) return@runOnUiThread
                    setEnabled(sheet, true)
                    r.fold(ok) { e -> err.text = friendly(e) }
                }
            }
        }
    }
    private fun <T> busy(job: () -> T) = Pending(job)

    private fun setEnabled(v: View, on: Boolean) { v.isEnabled = on; if (v is android.view.ViewGroup) for (i in 0 until v.childCount) setEnabled(v.getChildAt(i), on) }

    private fun friendly(e: Exception) = when {
        e is ApiError && e.code == "TENANT_NOT_FOUND" -> "Organization code not found."
        e is ApiError && e.code == "PLAN_UPGRADE_REQUIRED" -> "Your organization's plan does not include the phone app (SIM calling)."
        e is ApiError && e.code == "PASSWORD_CHANGE_REQUIRED" -> "Change your password on the website first, then log in here."
        e is ApiError -> e.message ?: "Something went wrong"
        else -> "Could not reach the server. Check the address and your internet."
    }
}
