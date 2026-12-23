package app.ubos.mobile

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ui.caption
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.segments
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** Home: who to call now, the next follow-ups, my numbers and my leads by stage. */
class HomeTab(a: MainActivity) : Tab(a) {
    private val ranges = listOf("today" to "Today", "week" to "7 days", "month" to "30 days")
    private var range = "today"
    private val stats = HashMap<String, JSONObject>()
    private var failed = false
    private val box = a.vertical().apply { setPadding(a.dp(16), a.dp(16), a.dp(16), a.dp(24)) }
    override val view: View = a.scroll(box)

    override fun opened() { draw(); load() }

    private fun load() {
        val r = range
        failed = false
        a.work({ Crm(a).stats(r) }, { failed = true; if (stats(r) == null) draw() }) { val old = stats(r)?.toString(); stats[r] = it; a.store.keep("stats-$r", it.toString()); if (r == range && it.toString() != old) draw() }
    }

    /** The numbers of a period; the last known ones while the new ones load. "Today" of an earlier day is not today. */
    private fun stats(r: String) = stats[r] ?: a.store.kept("stats-$r")?.let { runCatching { JSONObject(it) }.getOrNull() }?.takeIf { r != "today" || Ist.parse(it.str("since"))?.let(Ist::day) == Ist.day(System.currentTimeMillis()) }?.also { stats[r] = it }

    override fun draw() {
        val m = a.meta()
        box.removeAllViews()
        if (a.store.loadSync() == null) { box.addView(a.nothingYet()); return }
        val now = System.currentTimeMillis()
        box.addView(hero(m, now))
        val left = a.store.dialerIds.size - a.store.dialerPos
        if (a.store.dialerIds.isNotEmpty() && left > 0) box.addView(a.gap(a.card(14) { a.continueDialer() }.apply {
            val r = a.row()
            r.addView(a.label("Auto-dialer: $left ${if (left == 1) "lead" else "leads"} left to call", 15f, Ui.ink, true), LinearLayout.LayoutParams(0, -2, 1f))
            r.addView(a.label("Continue", 14f, Ui.brand, true))
            addView(r)
        }, 12))

        val next = m.followUps.sortedBy { Ist.parse(it.str("dueAt")) ?: 0L }.take(3)
        if (next.isNotEmpty()) {
            val head = a.section("Next follow-ups")
            head.addView(View(a), LinearLayout.LayoutParams(0, 1, 1f))
            head.addView(a.label("See all", 14f, Ui.brand, true).apply { gravity = Gravity.CENTER; background = a.pressable(Color.TRANSPARENT, 8); minHeight = a.dp(36); setPadding(a.dp(10), 0, a.dp(4), 0); setOnClickListener { a.open("follow") } })
            box.addView(head)
            box.addView(a.card(0).apply { clipToOutline = true; next.forEachIndexed { i, f -> if (i > 0) addView(rowLine()); addView(FollowRow.make(a, f, m, now)) } })
        }

        box.addView(a.section("My work"))
        box.addView(a.segments(ranges.map { it.second }, ranges.indexOfFirst { it.first == range }) { range = ranges[it].first; draw(); load() })
        val s = stats(range)
        if (s == null) box.addView(a.gap(if (failed) a.card().apply { addView(a.label("Your numbers could not be loaded.", 14f, Ui.muted)); addView(a.quiet("Try again") { load(); draw() }) } else a.loading(2), 10))
        else {
            box.addView(a.gap(numbers(s), 10))
            if (range != "today") box.addView(a.gap(days(s), 12))
        }

        val pipe = s?.optJSONArray("pipeline").objects()
        if (pipe.isNotEmpty()) {
            box.addView(a.section("My leads by stage"))
            val c = a.card(0).apply { clipToOutline = true; setPadding(a.dp(1), a.dp(8), a.dp(1), a.dp(8)) }
            val max = pipe.maxOf { it.optInt("count") }.coerceAtLeast(1)
            val open = m.allOpenStages().map { it.first }.toSet()
            for (p in pipe) c.addView(stage(p, max, p.optString("stageId") in open))
            box.addView(c)
        }
    }

    private fun rowLine() = a.divider().apply { (layoutParams as LinearLayout.LayoutParams).leftMargin = a.dp(72) }

    /** The one thing to do now: call everybody who is due. */
    private fun hero(m: Meta, now: Long): View {
        val end = Ist.endOfToday(now)
        val due = m.leads.mapNotNull { l -> Ist.parse(l.str("nextFollowUpAt"))?.takeIf { it <= end }?.let { l to it } }.sortedBy { it.second }
        val late = due.count { it.second < now }
        val c = a.vertical().apply {
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Ui.brand, Ui.brandDeep)).apply { cornerRadius = a.dp(20).toFloat() }
            setPadding(a.dp(20), a.dp(18), a.dp(20), a.dp(20))
        }
        val pale = Color.parseColor("#CFE6DD")
        val ids: List<String>
        if (due.isEmpty()) {
            ids = m.leads.map { it.getString("id") }
            c.addView(a.label("You are all caught up", 22f, Color.WHITE, true))
            c.addView(a.gap(a.label(if (ids.isEmpty()) "New leads will appear here." else "No follow-ups are due today. Call your other leads?", 14f, pale), 4))
        } else {
            ids = due.map { it.first.getString("id") }
            val r = a.row()
            r.addView(a.label("${due.size}", 40f, Color.WHITE, true).apply { includeFontPadding = false })
            val t = a.vertical().apply { setPadding(a.dp(14), 0, 0, 0) }
            t.addView(a.label(if (due.size == 1) "lead to call today" else "leads to call today", 18f, Color.WHITE, true))
            t.addView(a.label(listOfNotNull(if (late > 0) "$late overdue" else null, if (due.size > late) "${due.size - late} due later today" else null).joinToString(" · "), 14f, pale))
            r.addView(t)
            c.addView(r)
        }
        if (ids.isNotEmpty()) c.addView(a.gap(Btn(a, if (due.isEmpty()) "Call my ${ids.size} leads" else "Start calling", R.drawable.ic_call, Ui.brand, Color.WHITE, null) { a.startDialer(ids) }, 16))
        return c
    }

    private fun numbers(s: JSONObject): View {
        val c = a.card(0).apply { setPadding(a.dp(4), a.dp(8), a.dp(4), a.dp(8)) }
        val calls = s.optInt("calls"); val connected = s.optInt("connected")
        fun line(vararg cells: Triple<String, String, Int>) = a.row().apply { cells.forEach { (v, n, color) -> addView(a.vertical().apply { setPadding(a.dp(12), a.dp(10), a.dp(4), a.dp(10)); addView(a.label(v, 22f, color, true).oneLine()); addView(a.label(n, 13f, Ui.muted).oneLine()) }, LinearLayout.LayoutParams(0, -2, 1f)) } }
        c.addView(line(Triple("$calls", "Calls", Ui.ink), Triple("$connected", "Connected", if (connected > 0) Ui.ok else Ui.ink), Triple(Words.duration(s.optInt("talkSec")), "Talk time", Ui.ink)))
        c.addView(a.divider().apply { (layoutParams as LinearLayout.LayoutParams).apply { leftMargin = a.dp(12); rightMargin = a.dp(12) } })
        val won = s.optInt("leadsWon")
        c.addView(line(Triple("${s.optInt("uniqueLeads")}", "Leads called", Ui.ink), Triple("${s.optInt("leadsAdded")}", "Leads added", Ui.ink), Triple("$won", "Won", if (won > 0) Ui.ok else Ui.ink)))
        return c
    }

    /** Calls of each day as columns: the dark part is connected calls. Days without calls are shown as empty. */
    private fun days(s: JSONObject): View {
        val by = s.optJSONArray("byDay").objects().associateBy { it.optString("day") }
        val now = System.currentTimeMillis()
        val list = (if (range == "week") 6 downTo 0 else 29 downTo 0).map { back -> now - back * 86_400_000L }
        val max = (by.values.maxOfOrNull { it.optInt("calls") } ?: 0).coerceAtLeast(1)
        val c = a.card()
        c.addView(a.label("Calls by day", 15f, Ui.ink, true))
        c.addView(a.gap(a.row().apply {
            for ((n, color) in listOf("Connected" to Ui.brand, "Not connected" to missed)) { addView(View(a).apply { background = a.round(color, 3) }, LinearLayout.LayoutParams(a.dp(10), a.dp(10))); addView(a.label(n, 13f, Ui.muted).apply { setPadding(a.dp(6), 0, a.dp(14), 0) }) }
        }, 6))
        val chart = a.row().apply { gravity = Gravity.BOTTOM }
        val week = range == "week"
        val tall = 96
        for (ms in list) {
            val d = by[Ist.day(ms)]
            val calls = d?.optInt("calls") ?: 0; val connected = d?.optInt("connected") ?: 0
            val col = a.vertical().apply { gravity = Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM; contentDescription = "${Ist.dayName(ms, now)}: $calls calls, $connected connected" }
            if (week) col.addView(a.caption(if (calls > 0) "$calls" else "", 12f))
            val w = if (week) a.dp(22) else -1
            fun part(n: Int, color: Int) { if (n > 0) col.addView(View(a).apply { background = a.round(color, if (week) 4 else 2) }, LinearLayout.LayoutParams(w, maxOf(a.dp(tall) * n / max, a.dp(3))).apply { topMargin = a.dp(2) }) }
            part(calls - connected, missed); part(connected, Ui.brand)
            if (calls == 0) col.addView(View(a).apply { background = a.round(Ui.line, 2) }, LinearLayout.LayoutParams(w, a.dp(3)))
            if (week) col.addView(a.caption(Ist.weekday(ms), 12f, Ui.muted).apply { setPadding(0, a.dp(6), 0, 0) })
            chart.addView(col, LinearLayout.LayoutParams(0, -2, 1f).apply { if (!week) rightMargin = a.dp(2) })
        }
        c.addView(a.gap(chart, 14))
        if (!week) c.addView(a.row().apply { setPadding(0, a.dp(6), 0, 0); addView(a.label(Ist.dayName(list.first(), now), 12f, Ui.muted), LinearLayout.LayoutParams(0, -2, 1f)); addView(a.label("Today", 12f, Ui.muted)) })
        return c
    }
    private val missed = Color.parseColor("#A9CFC1")

    private fun stage(p: JSONObject, max: Int, canOpen: Boolean): View {
        val n = p.optInt("count")
        val r = a.vertical().apply { setPadding(a.dp(16), a.dp(8), a.dp(16), a.dp(8)); if (canOpen) { background = a.pressable(Color.WHITE, 0); setOnClickListener { a.showStage(p.optString("stageId")) } } }
        val t = a.row()
        t.addView(a.label(p.optString("stage"), 14f, Ui.ink).oneLine(), LinearLayout.LayoutParams(0, -2, 1f))
        t.addView(a.label("$n", 14f, Ui.ink, true))
        r.addView(t)
        val track = a.row().apply { background = a.round(Ui.grey, 3) }
        track.addView(View(a).apply { background = a.round(if (p.optBoolean("isWon")) Ui.ok else Ui.brand, 3) }, LinearLayout.LayoutParams(0, a.dp(6), n.toFloat()))
        track.addView(View(a), LinearLayout.LayoutParams(0, a.dp(6), (max - n).toFloat()))
        r.addView(a.gap(track, 6))
        return r
    }
}
