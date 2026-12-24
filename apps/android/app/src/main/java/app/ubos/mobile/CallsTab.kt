package app.ubos.mobile

import android.content.Intent
import android.graphics.Color
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.segments
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONArray
import org.json.JSONObject

/** My calls of the last 7 days from every channel, day by day, with calls that still wait to sync on top. */
class CallsTab(a: MainActivity) : Tab(a) {
    private val kinds = listOf("All", "Connected", "Not answered")
    private var kind = 0
    private var calls: List<JSONObject>? = null
    private var error: String? = null
    private val box = a.vertical().apply { setPadding(a.dp(16), a.dp(12), a.dp(16), a.dp(24)) }
    override val view: View = a.scroll(box)

    override fun opened() {
        if (calls == null) calls = a.store.kept("calls")?.let { runCatching { JSONArray(it).objects() }.getOrNull() }
        draw(); load()
    }

    private fun load() {
        error = null
        a.work({ Crm(a).calls(7) }, { error = it; draw() }) { calls = it; a.store.keep("calls", JSONArray(it).toString()); draw() }
    }

    override fun draw() {
        box.removeAllViews()
        val m = a.meta()
        val now = System.currentTimeMillis()
        box.addView(a.segments(kinds, kind) { kind = it; draw() })
        box.addView(a.gapped(a.outline("Sync calls and recordings", R.drawable.ic_sync) { a.startActivity(Intent(a, RecordingsActivity::class.java)) }, 10))
        fun shown(answered: Boolean) = kind == 0 || (kind == 1) == answered
        val waiting = a.queue.unsynced(100).filter { shown(it.answered) }
        group("Waiting to sync", waiting.map { c -> line(m, c.leadId, m.lead(c.leadId)?.optString("name") ?: c.number, c.direction, Ist.near(c.startedAt, now), c.talkSec, c.answered, c.disposition, null) })
        val list = calls
        when {
            list == null && error != null -> box.addView(a.empty(R.drawable.ic_cloud_off, "Calls could not be loaded", error!!, "Try again") { load(); draw() })
            list == null -> box.addView(a.loading(5).apply { setPadding(0, a.dp(16), 0, 0) })
            else -> {
                val some = list.filter { shown(it.optBoolean("answered")) }
                if (some.isEmpty() && waiting.isEmpty()) box.addView(a.empty(R.drawable.ic_history, if (kind == 0) "No calls in the last 7 days" else "No calls of this kind", "Calls with your customers appear here a moment after they end. Personal calls are never shown or sent.", if (kind == 0) "See who to call" else null) { a.open("leads") })
                some.groupBy { Ist.day(Ist.parse(it.str("startedAt")) ?: 0L) }.forEach { (_, day) ->
                    group(Ist.dayName(Ist.parse(day.first().str("startedAt")) ?: 0L, now), day.map { c ->
                        line(m, c.str("leadId"), c.str("name") ?: c.str("phoneDisplay") ?: "Unknown", c.optString("direction"), Ist.time(Ist.parse(c.str("startedAt")) ?: 0L), c.optInt("talkSec"), c.optBoolean("answered"), c.str("disposition"), c.str("recording"))
                    })
                }
            }
        }
    }

    private fun group(title: String, lines: List<View>) {
        if (lines.isEmpty()) return
        box.addView(a.section(title, lines.size))
        box.addView(a.listCard(lines, 68))
    }

    private fun line(m: Meta, leadId: String?, name: String, direction: String, at: String, talk: Int, answered: Boolean, disposition: String?, recording: String?): View {
        val r = a.row().apply { background = a.pressable(Color.WHITE, 0); setPadding(a.dp(16), a.dp(12), a.dp(12), a.dp(12)); if (leadId != null) setOnClickListener { a.openLead(leadId) } }
        r.addView(a.callIcon(direction, answered))
        val t = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(8), 0) }
        t.addView(a.label(name, 16f, Ui.ink, true).oneLine())
        t.addView(a.gapped(a.label(at + " · " + Words.result(talk, answered, disposition), 14f, Ui.muted).oneLine(), 1))
        recording(recording)?.let { t.addView(a.gapped(a.recordingLine(it), 3)) }
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        m.lead(leadId)?.str("dialNumber")?.let { n -> r.addView(a.iconButton(R.drawable.ic_call, "Call $name", Ui.brand, Ui.soft) { a.placeCall(n, leadId!!) }, LinearLayout.LayoutParams(a.dp(44), a.dp(44))) }
        return r
    }
}

fun recording(state: String?) = when (state) { "ready", "link" -> "Recording saved"; "uploading" -> "Recording uploading"; else -> null }

fun android.content.Context.recordingLine(s: String): View = row().apply { addView(icon(R.drawable.ic_mic, Ui.ok), LinearLayout.LayoutParams(dp(14), dp(14)).apply { rightMargin = dp(4) }); addView(label(s, 13f, Ui.ok)) }

/** Outgoing, incoming or not answered, as a picture in a circle. */
fun android.content.Context.callIcon(direction: String, answered: Boolean): View {
    val out = direction == "outbound"
    val res = if (out) R.drawable.ic_call_made else if (answered) R.drawable.ic_call_received else R.drawable.ic_call_missed
    return icon(res, if (answered) Ui.ok else Ui.bad).apply {
        scaleType = ImageView.ScaleType.CENTER; background = round(if (answered) Ui.okBg else Ui.badBg, 20); contentDescription = (if (out) "Outgoing" else "Incoming") + if (answered) " call" else " call, not answered"
        layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
    }
}
