package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pill
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Auto-dialer (power dialer): calls a list of leads one after another. After each call the outcome sheet opens;
 * once it is saved, the next lead is dialled after a short pause that can be skipped, paused or stopped.
 */
class DialerActivity : Activity() {
    private lateinit var store: Store
    private lateinit var box: LinearLayout
    private val handler = Handler(Looper.getMainLooper())
    private var countdown = -1
    private var paused = false
    private var stage = "idle" // idle | calling | outcome
    private var tries = 0
    private var started = false
    private val leads = HashMap<String, JSONObject>()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this)
        intent.getStringArrayListExtra("ids")?.let { ids -> store.dialerIds = ids.distinct(); store.dialerPos = 0; store.dialerWaiting = 0 }
        Meta(store.loadSync()).leads.forEach { leads[it.getString("id")] = it }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        box = column(18)
        show(ScrollView(this).apply { addView(box) })
        // Leads found by search may not be in the last sync: fetch the ones we do not know.
        val unknown = store.dialerIds.filter { it !in leads }
        if (unknown.isNotEmpty()) thread {
            for (id in unknown.take(50)) runCatching { val l = Crm(this).lead(id); leads[id] = l }
            runOnUiThread { render() }
        }
    }

    override fun onResume() {
        super.onResume()
        if (store.dialerWaiting > 0 && stage != "outcome") { started = true; stage = "calling"; afterCall(); return }
        if (stage == "outcome") { stage = "idle"; if (Queue(this).nextOutcome() == null) next(true) else openOutcome(); return }
        render()
    }

    override fun onPause() { super.onPause(); handler.removeCallbacksAndMessages(null) }

    private fun current(): JSONObject? = store.dialerIds.getOrNull(store.dialerPos)?.let { leads[it] }

    /** Back from the phone app: read the call log, then ask how the call went. */
    private fun afterCall() {
        render()
        thread {
            runCatching { Sync(this).capture() }
            val pending = Queue(this).nextOutcome()
            runOnUiThread {
                if (pending != null) { store.dialerWaiting = 0; openOutcome() }
                else if (++tries < 4) handler.postDelayed({ afterCall() }, 1_500) // the call log entry can take a moment
                else { tries = 0; store.dialerWaiting = 0; next(true) }
            }
        }
    }

    private fun openOutcome() {
        val q = Queue(this).nextOutcome() ?: return next(true)
        stage = "outcome"; tries = 0
        startActivity(Intent(this, OutcomeActivity::class.java).putExtra("id", q.externalId))
    }

    /** Moves to the next lead and, unless paused, counts down to dial it. */
    private fun next(advance: Boolean) {
        if (advance) store.dialerPos = store.dialerPos + 1
        thread { runCatching { Sync(this).flush() } }
        if (store.dialerPos >= store.dialerIds.size) { render(); return }
        countdown = if (paused) -1 else store.dialerGapSec
        render()
        tick()
    }

    private fun tick() {
        handler.removeCallbacksAndMessages(null)
        if (countdown < 0 || paused) return
        if (countdown == 0) { dial(); return }
        handler.postDelayed({ countdown--; render(); tick() }, 1_000)
    }

    private fun dial() {
        countdown = -1
        val l = current() ?: return next(true)
        val number = l.str("dialNumber")
        if (number == null) { toast("No number for " + l.optString("name") + ". Skipped."); return next(true) }
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.READ_CALL_LOG), 1); return }
        store.dialNumber = Phones.key(number); store.dialLead = l.getString("id")
        store.dialerWaiting = System.currentTimeMillis()
        stage = "calling"
        startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number")))
    }

    private fun stop() { handler.removeCallbacksAndMessages(null); store.dialerIds = emptyList(); store.dialerPos = 0; store.dialerWaiting = 0; finish() }

    private fun render() {
        box.removeAllViews()
        val ids = store.dialerIds
        val pos = store.dialerPos
        box.addView(label("Auto-dialer", 22f, Ui.ink, true))
        if (pos >= ids.size) {
            box.addView(gap(label("Done! You went through ${ids.size} ${if (ids.size == 1) "lead" else "leads"}.", 16f, Ui.ok, true), 16))
            box.addView(gap(primary("Close") { stop() }, 16))
            return
        }
        box.addView(label("Lead ${pos + 1} of ${ids.size}", 14f, Ui.muted))
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; background = round(Ui.line, 4) }
        bar.addView(android.view.View(this).apply { background = round(Ui.brand, 4) }, LinearLayout.LayoutParams(0, dp(6), (pos + 1).toFloat()))
        bar.addView(android.view.View(this), LinearLayout.LayoutParams(0, dp(6), (ids.size - pos - 1).toFloat().coerceAtLeast(0.001f)))
        box.addView(gap(bar, 8))
        val l = current()
        val c = card(16)
        if (l == null) c.addView(label("Loading lead…", 15f, Ui.muted))
        else {
            c.addView(label(l.optString("name"), 22f, Ui.ink, true))
            listOfNotNull(l.str("phoneDisplay") ?: l.str("mobile"), l.str("city")).joinToString(" · ").takeIf { it.isNotEmpty() }?.let { c.addView(label(it, 15f, Ui.muted)) }
            val tags = row().apply { setPadding(0, dp(6), 0, 0) }
            l.str("stage")?.let { tags.addView(pill(it), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
            l.str("status")?.let { tags.addView(pill(it, Ui.warn, Ui.warnBg), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
            l.str("lastDisposition")?.let { tags.addView(pill("Last: " + it.replace('_', ' '), Ui.muted, Ui.bg)) }
            c.addView(tags)
            Ist.parse(l.str("nextFollowUpAt"))?.let { c.addView(gap(label("Follow-up: " + Ist.dateTime(it), 14f, Ui.brand), 6)) }
            // The call script of this business line, if there is one.
            store.loadSync()?.optJSONArray("scripts").objects().firstOrNull { it.optString("workspaceId") == l.optString("workspaceId") }?.let { s ->
                c.addView(section("SCRIPT")); c.addView(label(s.optString("body"), 14f, Ui.ink))
            }
        }
        box.addView(gap(c, 14))
        val state: TextView = label(when {
            stage == "calling" -> "Waiting for the call to end…"
            paused -> "Paused"
            countdown > 0 -> "Calling in $countdown…"
            else -> "Ready"
        }, 16f, Ui.brand, true).apply { gravity = Gravity.CENTER }
        box.addView(gap(state, 16))
        box.addView(gap(primary(if (stage == "calling") "Call again" else "Call now") { paused = false; dial() }, 12))
        val r = row()
        r.addView(outline("Skip") { handler.removeCallbacksAndMessages(null); stage = "idle"; store.dialerWaiting = 0; next(true) }, LinearLayout.LayoutParams(0, -2, 1f))
        r.addView(outline(if (paused) "Resume" else "Pause") { paused = !paused; if (paused) { countdown = -1; handler.removeCallbacksAndMessages(null); render() } else next(false) }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(6) })
        r.addView(outline("Stop") { stop() }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(6) })
        box.addView(gap(r, 8))
        if (l != null) box.addView(gap(outline("Open lead") { startActivity(Intent(this, LeadActivity::class.java).putExtra("id", l.getString("id"))) }, 8))
        // The first call starts by itself after a short pause.
        if (!started && stage == "idle" && !paused && store.dialerWaiting == 0L) { started = true; countdown = store.dialerGapSec.coerceAtMost(3); handler.post { tick() } }
    }
}
