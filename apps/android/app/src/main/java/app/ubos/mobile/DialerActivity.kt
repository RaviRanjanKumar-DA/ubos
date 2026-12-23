package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.caption
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.statusTag
import app.ubos.mobile.Ui.tag
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.vertical
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Auto-dialer (power dialer): calls a list of leads one after another. After each call the outcome sheet opens;
 * once it is saved, the next lead is dialled after a short pause that can be skipped, paused or stopped.
 */
class DialerActivity : Activity() {
    private lateinit var store: Store
    private lateinit var box: LinearLayout
    private lateinit var controls: LinearLayout
    private var state: TextView? = null
    private val meta by lazy { Meta(store.loadSync()) }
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
        meta.leads.forEach { leads[it.getString("id")] = it }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        box = column(16)
        controls = vertical().apply { setBackgroundColor(Color.WHITE); setPadding(dp(16), dp(14), dp(16), dp(14)) }
        show(topBar("Auto-dialer", quiet("Stop", fg = Ui.bad) { stop() }), scroll(box), controls)
        // Leads found by search may not be in the last sync: fetch the ones we do not know.
        val unknown = store.dialerIds.filter { it !in leads }
        if (unknown.isNotEmpty()) thread {
            for (id in unknown.take(50)) runCatching { val l = Crm(this).lead(id); leads[id] = l }
            runOnUiThread { if (!isDestroyed) render() }
        }
    }

    override fun onResume() {
        super.onResume()
        if (store.dialerWaiting > 0 && stage != "outcome") { started = true; stage = "calling"; afterCall(); return }
        if (stage == "outcome") { stage = "idle"; if (Queue(this).nextOutcome() == null) next(true) else openOutcome(); return }
        render()
    }

    /** Leaving this screen (to read the lead, say) stops the countdown: nobody is called behind the person's back. */
    override fun onPause() { super.onPause(); handler.removeCallbacksAndMessages(null); if (countdown > 0) { countdown = -1; paused = true } }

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
        handler.postDelayed({ countdown--; state?.text = words(); tick() }, 1_000)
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
        try { startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number"))) } catch (_: Exception) { store.dialerWaiting = 0; stage = "idle"; paused = true; toast("This phone cannot make calls."); render() }
    }

    private fun stop() { handler.removeCallbacksAndMessages(null); store.dialerIds = emptyList(); store.dialerPos = 0; store.dialerWaiting = 0; finish() }

    override fun onRequestPermissionsResult(c: Int, p: Array<out String>, g: IntArray) { if (checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED) dial() else toast("Allow calling to use the auto-dialer.") }

    private fun words() = when {
        stage == "calling" -> "Waiting for the call to end…"
        paused -> "Paused"
        countdown > 0 -> "Calling in $countdown"
        else -> "Ready to call"
    }

    private fun render() {
        box.removeAllViews(); controls.removeAllViews()
        val ids = store.dialerIds
        val pos = store.dialerPos
        if (pos >= ids.size) {
            box.addView(empty(R.drawable.ic_check_circle, "List finished", "You went through ${ids.size} ${if (ids.size == 1) "lead" else "leads"}. Well done!"))
            controls.addView(primary("Close") { stop() }, Ui.lp())
            return
        }
        val top = row()
        top.addView(label("Lead ${pos + 1} of ${ids.size}", 15f, Ui.ink, true), LinearLayout.LayoutParams(0, -2, 1f))
        top.addView(label((ids.size - pos - 1).let { if (it == 0) "Last one" else "$it more after this" }, 14f, Ui.muted))
        box.addView(top)
        val bar = LinearLayout(this).apply { background = round(Ui.line, 3) }
        bar.addView(View(this).apply { background = round(Ui.brand, 3) }, LinearLayout.LayoutParams(0, dp(6), (pos + 1).toFloat()))
        bar.addView(View(this), LinearLayout.LayoutParams(0, dp(6), (ids.size - pos - 1).toFloat()))
        box.addView(gap(bar, 8))

        val l = current()
        val now = System.currentTimeMillis()
        if (l == null) box.addView(gap(loading(1), 16))
        else {
            val c = card(20) { startActivity(Intent(this, LeadActivity::class.java).putExtra("id", l.getString("id"))) }
            c.gravity = Gravity.CENTER_HORIZONTAL
            c.addView(avatar(l.optString("name"), 72))
            c.addView(gap(label(l.optString("name"), 24f, Ui.ink, true).apply { gravity = Gravity.CENTER }, 12))
            listOfNotNull(l.str("phoneDisplay") ?: l.str("mobile"), l.str("city")).joinToString(" · ").takeIf { it.isNotEmpty() }?.let { c.addView(gap(label(it, 15f, Ui.muted).apply { gravity = Gravity.CENTER }, 2)) }
            val marks = listOfNotNull(l.str("stage")?.let { tag(it) }, l.str("status")?.let { statusTag(it) })
            if (marks.isNotEmpty()) c.addView(row().apply { gravity = Gravity.CENTER; marks.forEach { addView(it, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(3); rightMargin = dp(3) }) } }, Ui.lp().apply { topMargin = dp(10) })
            Ist.parse(l.str("nextFollowUpAt"))?.let { c.addView(dueLine(it, now), LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(12) }) }
            val note = meta.followUps.firstOrNull { it.str("leadId") == l.getString("id") }?.str("note")
            if (note != null) c.addView(gap(label(note, 15f, Ui.ink).apply { gravity = Gravity.CENTER }, 4))
            l.str("lastDisposition")?.let { c.addView(gap(label("Last call: " + Words.pretty(it), 14f, Ui.muted).apply { gravity = Gravity.CENTER }, 6)) }
            c.addView(gap(label("Open lead", 14f, Ui.brand, true).apply { gravity = Gravity.CENTER }, 12))
            box.addView(gap(c, 16))
            // The call script of this business line, if there is one.
            script(l)?.let { s -> box.addView(section("Script")); box.addView(card().apply { addView(label(s, 15f, Ui.ink).apply { setLineSpacing(0f, 1.2f) }) }) }
        }

        state = label(words(), 17f, if (paused) Ui.warn else Ui.brand, true).apply { gravity = Gravity.CENTER }
        controls.addView(state)
        val r = row().apply { gravity = Gravity.CENTER }
        fun round(icon: Int, name: String, size: Int, fg: Int, fill: Int, click: () -> Unit) = r.addView(vertical().apply {
            gravity = Gravity.CENTER_HORIZONTAL; contentDescription = name; setOnClickListener { click() }
            addView(icon(icon, fg).apply { scaleType = ImageView.ScaleType.CENTER; background = pressable(fill, size / 2); isDuplicateParentStateEnabled = true }, LinearLayout.LayoutParams(dp(size), dp(size)))
            addView(caption(name).apply { setPadding(0, dp(6), 0, 0) })
        }, LinearLayout.LayoutParams(0, -2, 1f))
        round(R.drawable.ic_skip_next, "Skip", 56, Ui.ink, Ui.grey) { handler.removeCallbacksAndMessages(null); stage = "idle"; store.dialerWaiting = 0; next(true) }
        round(R.drawable.ic_call, if (stage == "calling") "Call again" else "Call now", 72, Color.WHITE, Ui.brand) { paused = false; dial() }
        round(if (paused) R.drawable.ic_play_arrow else R.drawable.ic_pause, if (paused) "Resume" else "Pause", 56, Ui.ink, Ui.grey) { paused = !paused; if (paused) { countdown = -1; handler.removeCallbacksAndMessages(null); render() } else next(false) }
        controls.addView(gap(r, 12))
        // The first call starts by itself after a short pause.
        if (!started && stage == "idle" && !paused && store.dialerWaiting == 0L) { started = true; countdown = store.dialerGapSec.coerceAtMost(3); state?.text = words(); handler.post { tick() } }
    }

    private fun script(l: JSONObject) = store.loadSync()?.optJSONArray("scripts").objects().firstOrNull { it.optString("workspaceId") == l.optString("workspaceId") }?.str("body")
}
