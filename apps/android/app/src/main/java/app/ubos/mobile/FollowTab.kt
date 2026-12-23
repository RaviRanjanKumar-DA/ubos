package app.ubos.mobile

import android.graphics.Color
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ask.pickFollowUp
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** Follow-ups that are late, due today and due tomorrow, with my tasks. */
class FollowTab(a: MainActivity) : Tab(a) {
    private val box = a.vertical().apply { setPadding(a.dp(16), a.dp(4), a.dp(16), a.dp(24)) }
    override val view: View = a.scroll(box)

    override fun draw() {
        box.removeAllViews()
        if (a.store.loadSync() == null) { box.addView(a.gapped(a.nothingYet(), 12)); return }
        val m = a.meta()
        val now = System.currentTimeMillis()
        val end = Ist.endOfToday(now)
        fun at(f: JSONObject) = Ist.parse(f.str("dueAt")) ?: 0L
        val all = m.followUps.filter { it.optString("id") !in done }.sortedBy(::at)
        val late = all.filter { at(it) < now }
        val today = all.filter { at(it) in now..end }
        val later = all.filter { at(it) > end }
        val ids = (late + today).mapNotNull { it.str("leadId") }.distinct()
        if (ids.isNotEmpty()) box.addView(a.gapped(a.primary(if (ids.size == 1) "Call the 1 lead due" else "Call all ${ids.size} leads due", R.drawable.ic_call) { a.startDialer(ids) }, 12))
        fun group(title: String, list: List<JSONObject>, draw: (JSONObject) -> View) {
            if (list.isEmpty()) return
            box.addView(a.section(title, list.size))
            box.addView(a.listCard(list.map(draw), 72))
        }
        group("Overdue", late) { FollowRow.make(a, it, m, now) }
        group("Today", today) { FollowRow.make(a, it, m, now) }
        group("Tomorrow", later) { FollowRow.make(a, it, m, now) }
        val tasks = m.tasks.filter { it.optString("id") !in done }
        group("Tasks", tasks) { task(it, m, now) }
        if (all.isEmpty() && tasks.isEmpty()) box.addView(if (m.sells == false) a.empty(R.drawable.ic_event_available, "No tasks waiting", "Tasks that somebody gives you, and that are due by tomorrow, show up here.") else a.empty(R.drawable.ic_event_available, "Nothing waiting", "No follow-ups or tasks are due before tomorrow night.", "See my leads") { a.open("leads") })
    }

    private fun task(t: JSONObject, m: Meta, now: Long) = a.taskRow(t, m, now)

    companion object {
        /** Marked done on this phone, until the next sync leaves them out too. */
        val done = HashSet<String>()

        /** Takes it off the list at once; it comes back if UBOS did not accept it. */
        fun finish(a: MainActivity, id: String, said: String, send: () -> Unit, draw: () -> Unit) {
            done += id; draw()
            a.work({ send() }, { done -= id; draw(); a.toast(it) }) { a.toast(said); a.refresh() }
        }
    }
}

/** One follow-up in a list: who, when, what for; call, or mark it done. */
object FollowRow {
    fun make(a: MainActivity, f: JSONObject, m: Meta, now: Long): View {
        val lead = m.lead(f.str("leadId"))
        val name = lead?.str("name") ?: f.str("leadName") ?: "Lead"
        val r = a.row().apply { background = a.pressable(Color.WHITE, 0); setPadding(a.dp(16), a.dp(12), a.dp(12), a.dp(12)); f.str("leadId")?.let { id -> setOnClickListener { a.openLead(id) } } }
        // A small screen with large text has no room for the circle beside two buttons.
        val roomy = a.resources.configuration.let { it.screenWidthDp / it.fontScale } >= 300
        if (roomy) r.addView(a.avatar(name))
        val t = a.vertical().apply { setPadding(a.dp(if (roomy) 12 else 0), 0, a.dp(4), 0) }
        t.addView(a.label(name, 16f, Ui.ink, true).oneLine())
        (f.str("note") ?: lead?.str("stage"))?.let { t.addView(a.gapped(a.label(it, 14f, Ui.muted).oneLine(), 1)) }
        Ist.parse(f.str("dueAt"))?.let { t.addView(a.gapped(a.dueLine(it, now), 4)) }
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        r.addView(a.iconButton(R.drawable.ic_check, "Mark done: $name", Ui.brand, Ui.soft) { finish(a, f, name) }, LinearLayout.LayoutParams(a.dp(44), a.dp(44)).apply { rightMargin = a.dp(8) })
        lead?.str("dialNumber")?.let { n -> r.addView(a.iconButton(R.drawable.ic_call, "Call $name", Color.WHITE, Ui.brand) { a.placeCall(n, lead.getString("id")) }, LinearLayout.LayoutParams(a.dp(44), a.dp(44))) }
        return r
    }

    private fun finish(a: MainActivity, f: JSONObject, name: String) {
        val id = f.getString("id")
        val lead = f.str("leadId")
        a.pick("Follow-up with $name", listOf("Mark as done", "Mark as done and plan the next one")) { i ->
            fun save(next: Long?) = FollowTab.finish(a, id, if (next == null) "Follow-up done" else "Next follow-up: " + Ist.dateTime(next), { Crm(a).followUpDone(id, "Done"); if (next != null && lead != null) Crm(a).followUp(lead, next, null) }) { a.redraw() }
            if (i == 0) save(null) else a.pickFollowUp { save(it) }
        }
    }
}

/** One of my tasks in a list. */
fun MainActivity.taskRow(t: JSONObject, m: Meta, now: Long): View {
    val lead = t.str("leadId")
    val a = this
    val r = a.row().apply { background = a.pressable(Color.WHITE, 0); setPadding(a.dp(16), a.dp(12), a.dp(8), a.dp(12)); if (lead != null) setOnClickListener { a.openLead(lead) } }
    r.addView(a.icon(R.drawable.ic_flag, Ui.info).apply { scaleType = android.widget.ImageView.ScaleType.CENTER; background = with(Ui) { a.round(infoBg, 22) } }, LinearLayout.LayoutParams(a.dp(44), a.dp(44)))
    val x = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(8), 0) }
    x.addView(a.label(t.optString("title"), 15f, Ui.ink, true).apply { maxLines = 2 })
    m.lead(lead)?.let { x.addView(a.label(it.optString("name"), 14f, Ui.muted).oneLine()) }
    Ist.parse(t.str("dueAt"))?.let { x.addView(a.gapped(a.dueLine(it, now), 4)) }
    r.addView(x, LinearLayout.LayoutParams(0, -2, 1f))
    r.addView(a.iconButton(R.drawable.ic_check, "Mark task done", Ui.brand, Ui.soft) {
        a.pick(t.optString("title"), listOf("Mark as done")) { FollowTab.finish(a, t.getString("id"), "Task done", { Crm(a).taskDone(t.getString("id")) }) { a.redraw() } }
    }, LinearLayout.LayoutParams(a.dp(44), a.dp(44)))
    return r
    }
