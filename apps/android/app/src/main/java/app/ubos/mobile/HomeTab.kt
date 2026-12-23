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
import app.ubos.mobile.Ui.listCard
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

/** Home: who to call now, the features used most, the next follow-ups, my numbers and my leads by stage. */
class HomeTab(a: MainActivity) : Tab(a) {
    private val ranges = listOf("today" to "Today", "week" to "7 days", "month" to "30 days")
    private var range = "today"
    private val stats = HashMap<String, JSONObject>()
    private var failed = false
    private val head = a.vertical()
    private val box = a.vertical().apply { setPadding(a.dp(16), 0, a.dp(16), a.dp(36)) }
    override val view: View = a.scroll(a.vertical().apply { addView(head); addView(box) })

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
        head.removeAllViews()
        box.removeAllViews()
        val now = System.currentTimeMillis()
        head.addView(hero(m, now))
        if (a.store.loadSync() == null) { box.addView(a.gap(a.nothingYet(), 16)); return }
        box.addView(a.gap(shortcuts(), 16))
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
            box.addView(a.listCard(next.map { FollowRow.make(a, it, m, now) }, 72))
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
            val c = a.listCard(emptyList()).apply { setPadding(0, a.dp(8), 0, a.dp(8)) }
            val max = pipe.maxOf { it.optInt("count") }.coerceAtLeast(1)
            val open = m.allOpenStages().map { it.first }.toSet()
            for (p in pipe) c.addView(stage(p, max, p.optString("stageId") in open))
            box.addView(c)
        }
    }

    /** The features this person put on Home (or uses most), and the way to all the others. */
    private fun shortcuts(): View {
        val menu = a.menu
        val tiles = arrayListOf(Look.tile(a, "Add lead", R.drawable.ic_person_add, Ui.ok) { a.addLead() })
        menu?.home(a.store.pins, MenuTab.HOME).orEmpty().forEach { p -> tiles += Look.tile(a, p.label, Look.icon(p), Look.colour(p.group), if (p.href == "/app/chat") a.chatUnread() else 0) { WebActivity.open(a, p.href, p.label) } }
        tiles += Look.tile(a, "All features", R.drawable.ic_grid_view, Ui.brand) { a.open("menu") }
        return Look.grid(a, tiles)
    }

    /** The one thing to do now: call everybody who is due. It continues the green bar on top. */
    private fun hero(m: Meta, now: Long): View {
        val end = Ist.endOfToday(now)
        val due = m.leads.mapNotNull { l -> Ist.parse(l.str("nextFollowUpAt"))?.takeIf { it <= end }?.let { l to it } }.sortedBy { it.second }
        val late = due.count { it.second < now }
        val c = a.vertical().apply {
            val r = a.dp(26).toFloat()
            background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Ui.brand, Ui.brandDeep)).apply { cornerRadii = floatArrayOf(0f, 0f, 0f, 0f, r, r, r, r) }
            setPadding(a.dp(16), a.dp(8), a.dp(16), a.dp(20))
        }
        val hour = java.util.Calendar.getInstance(Ist.zone).get(java.util.Calendar.HOUR_OF_DAY)
        val first = a.store.userName.substringBefore(' ')
        c.addView(a.label((if (hour < 12) "Good morning" else if (hour < 17) "Good afternoon" else "Good evening") + (if (first.isEmpty()) "" else ", $first"), 22f, Color.WHITE, true).oneLine())
        c.addView(a.gap(a.label(listOf(Ist.weekday(now) + ", " + Ist.date(now), a.store.organization).filter { it.isNotEmpty() }.joinToString(" · "), 14f, Ui.pale).oneLine(), 2))
        if (a.store.loadSync() == null) return c

        val panel = a.vertical().apply { background = a.round(0x1FFFFFFF, 18, 0x33FFFFFF); setPadding(a.dp(16), a.dp(14), a.dp(16), a.dp(16)) }
        val ids: List<String>
        if (due.isEmpty()) {
            ids = m.leads.map { it.getString("id") }
            panel.addView(a.label("You are all caught up", 19f, Color.WHITE, true))
            panel.addView(a.gap(a.label(if (ids.isEmpty()) "New leads will appear here." else "No follow-ups are due today. Call your other leads?", 14f, Ui.pale), 4))
        } else {
            ids = due.map { it.first.getString("id") }
            val r = a.row()
            r.addView(a.label("${due.size}", 40f, Color.WHITE, true).apply { includeFontPadding = false })
            val t = a.vertical().apply { setPadding(a.dp(14), 0, 0, 0) }
            t.addView(a.label(if (due.size == 1) "lead to call today" else "leads to call today", 17f, Color.WHITE, true))
            t.addView(a.label(listOfNotNull(if (late > 0) "$late overdue" else null, if (due.size > late) "${due.size - late} due later today" else null).joinToString(" · "), 14f, Ui.pale))
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            panel.addView(r)
        }
        if (ids.isNotEmpty()) panel.addView(a.gap(Btn(a, if (due.isEmpty()) "Call my ${ids.size} leads" else "Start calling", R.drawable.ic_call, Ui.brandDeep, Color.WHITE, null) { a.startDialer(ids) }, 14))
        c.addView(a.gap(panel, 16))
        return c
    }

    /** How many calls were answered as a ring, and the other numbers around it. */
    private fun numbers(s: JSONObject): View {
        val calls = s.optInt("calls"); val connected = s.optInt("connected"); val won = s.optInt("leadsWon")
        fun cell(v: String, n: String, color: Int = Ui.ink) = a.vertical().apply { addView(a.label(v, 20f, color, true).oneLine()); addView(a.label(n, 13f, Ui.muted).oneLine()) }
        val c = a.card()
        val r = a.row()
        r.addView(Ring(a, connected, calls, Ui.brand, Ui.grey, Ui.ink), LinearLayout.LayoutParams(a.dp(96), a.dp(96)))
        val t = a.vertical().apply { setPadding(a.dp(18), 0, 0, 0) }
        t.addView(a.label("$connected of $calls calls answered", 15f, Ui.ink, true))
        t.addView(a.gap(a.row().apply { addView(cell("$calls", "Calls"), LinearLayout.LayoutParams(0, -2, 1f)); addView(cell(Words.duration(s.optInt("talkSec")), "Talk time"), LinearLayout.LayoutParams(0, -2, 1.3f)) }, 10))
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        c.addView(r)
        c.addView(a.divider().apply { (layoutParams as LinearLayout.LayoutParams).apply { topMargin = a.dp(14); bottomMargin = a.dp(12) } })
        c.addView(a.row().apply { listOf(cell("${s.optInt("uniqueLeads")}", "Leads called"), cell("${s.optInt("leadsAdded")}", "Leads added"), cell("$won", "Won", if (won > 0) Ui.ok else Ui.ink)).forEach { addView(it, LinearLayout.LayoutParams(0, -2, 1f)) } })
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
