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
import app.ubos.mobile.Ui.icon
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

/**
 * Home follows the role. With leads: who to call now, the next follow-ups, my numbers and my leads by stage. In every
 * other department: its numbers and what to do first (see mobile-home.ts on the server).
 */
class HomeTab(a: MainActivity) : Tab(a) {
    private val ranges = listOf("today" to "Today", "week" to "7 days", "month" to "30 days")
    private var range = "today"
    private val stats = HashMap<String, JSONObject>()
    private var failed = false
    private val head = a.vertical()
    private val box = a.vertical().apply { setPadding(a.dp(16), 0, a.dp(16), a.dp(36)) }
    override val view: View = a.scroll(a.vertical().apply { addView(head); addView(box) })

    /** The department cards for this person's role, as UBOS sent them. */
    private var cards: JSONObject? = a.store.kept("home")?.let { runCatching { JSONObject(it) }.getOrNull() }
    private var cardsAt = 0L
    /** True for the first drawing after Home was opened: only then things move. */
    private var fresh = false

    override fun opened() { fresh = true; draw(); fresh = false; cardsAt = 0; load(); loadCards() }

    /** The role changed: nothing of the old one stays on screen. */
    fun forget() { cards = null; cardsAt = 0; stats.clear() }

    private fun loadCards() {
        val now = System.currentTimeMillis()
        if (now - cardsAt < 120_000 || a.store.loadSync() == null) return
        cardsAt = now
        val line = a.store.workspaceId to a.store.access
        a.work({ Web(a).home() }, { }) { if (line != a.store.workspaceId to a.store.access) cardsAt = 0 else { val old = cards?.toString(); cards = it; if (it.toString() != old) draw() } }
    }

    private fun load() {
        if (a.meta().sells != true) return
        val r = range
        failed = false
        a.work({ Crm(a).stats(r) }, { failed = true; if (stats(r) == null) draw() }) { val old = stats(r)?.toString(); stats[r] = it; a.store.keep("stats-$r", it.toString()); if (r == range && it.toString() != old) draw() }
    }

    /** The numbers of a period; the last known ones while the new ones load. "Today" of an earlier day is not today. */
    private fun stats(r: String) = stats[r] ?: a.store.kept("stats-$r")?.let { runCatching { JSONObject(it) }.getOrNull() }?.takeIf { r != "today" || Ist.parse(it.str("since"))?.let(Ist::day) == Ist.day(System.currentTimeMillis()) }?.also { stats[r] = it }

    override fun draw() {
        val m = a.meta()
        val now = System.currentTimeMillis()
        head.removeAllViews()
        box.removeAllViews()
        loadCards()
        val departments = cards?.optJSONArray("cards").objects()
        // Whoever has leads of their own starts with calling them; the others with the numbers of their department.
        val own = m.sells == true && (m.leads.isNotEmpty() || departments.isEmpty())
        head.addView(hero(m, now, own, departments.firstOrNull()))
        if (a.store.loadSync() == null) { box.addView(a.gap(a.nothingYet(), 16)); return }
        box.addView(a.gap(shortcuts(m), 16))
        if (own) mine(m, now)
        val tasks = if (m.sells == false) m.tasks.filter { it.optString("id") !in FollowTab.done }.take(3) else emptyList()
        if (tasks.isNotEmpty()) { more("My tasks") { a.open("follow") }; box.addView(a.listCard(tasks.map { a.taskRow(it, m, now) }, 72)) }
        departments.forEachIndexed { i, d -> department(d, tiles = own || i > 0) }
        if (fresh) (0 until box.childCount).forEach { i -> with(Ui) { box.getChildAt(i).rise(minOf(i, 6)) } }
    }

    private fun more(title: String, click: () -> Unit) {
        val head = a.section(title)
        head.addView(View(a), LinearLayout.LayoutParams(0, 1, 1f))
        head.addView(a.label("See all", 14f, Ui.brand, true).apply { gravity = Gravity.CENTER; background = a.pressable(Color.TRANSPARENT, 8); minHeight = a.dp(36); setPadding(a.dp(10), 0, a.dp(4), 0); setOnClickListener { click() } })
        box.addView(head)
    }

    /** One department: its numbers and what to do first. `tiles` is off when the numbers are already on top of the screen. */
    private fun department(d: JSONObject, tiles: Boolean) {
        val lines = d.optJSONArray("rows").objects()
        val numbers = if (tiles) d.optJSONArray("tiles").objects() else emptyList()
        if (numbers.isEmpty() && lines.isEmpty()) return
        val color = Look.colour(d.optString("id"))
        val title = d.optString("title")
        fun open() = WebActivity.open(a, d.optString("href"), null)
        if (numbers.isEmpty()) more(d.str("rowsTitle") ?: title, ::open)
        else {
            more(title, ::open)
            val grid = a.card(12)
            numbers.chunked(2).forEachIndexed { i, pair ->
                grid.addView(a.row().apply {
                    pair.forEachIndexed { k, t ->
                        addView(a.vertical().apply {
                            background = a.round(Look.pale(color), 14); setPadding(a.dp(14), a.dp(12), a.dp(10), a.dp(12))
                            addView(a.label(t.optString("value"), 21f, tone(t.str("tone"), color), true).oneLine())
                            addView(a.label(t.optString("label"), 13f, Ui.muted).oneLine())
                        }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (k > 0) leftMargin = a.dp(10) })
                    }
                    if (pair.size == 1) addView(View(a), LinearLayout.LayoutParams(0, 1, 1f).apply { leftMargin = a.dp(10) })
                }, Ui.lp().apply { if (i > 0) topMargin = a.dp(10) })
            }
            box.addView(grid)
            if (lines.isNotEmpty()) box.addView(a.label(d.optString("rowsTitle"), 14f, Ui.muted, true).apply { setPadding(a.dp(2), a.dp(14), 0, a.dp(8)) })
        }
        if (lines.isNotEmpty()) box.addView(a.listCard(lines.map { row(it, color) }, 66))
    }

    private fun tone(t: String?, usual: Int) = when (t) { "bad" -> Ui.bad; "warn" -> Ui.warn; "good" -> Ui.ok; else -> usual }

    private fun row(l: JSONObject, color: Int) = a.row().apply {
        background = a.pressable(Color.WHITE, 0); minimumHeight = a.dp(62); setPadding(a.dp(14), a.dp(10), a.dp(14), a.dp(10)); setOnClickListener { WebActivity.open(a, l.optString("href"), l.optString("title"), l.str("workspaceId")) }
        addView(a.label(Ui.initials(l.optString("title")), 14f, color, true).apply { gravity = Gravity.CENTER; background = a.round(Look.pale(color), 12) }, LinearLayout.LayoutParams(a.dp(40), a.dp(40)))
        val t = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(10), 0) }
        t.addView(a.label(l.optString("title"), 15f, Ui.ink, true).oneLine())
        l.str("sub")?.let { t.addView(a.label(it, 13f, Ui.muted).oneLine()) }
        addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        l.str("right")?.let { addView(a.label(it, 14f, tone(l.str("tone"), Ui.ink), true).oneLine()) }
    }

    /** Calling, follow-ups, my numbers and my leads by stage: for people who have leads. */
    private fun mine(m: Meta, now: Long) {
        val left = a.store.dialerIds.size - a.store.dialerPos
        if (a.store.dialerIds.isNotEmpty() && left > 0) box.addView(a.gap(a.card(14) { a.continueDialer() }.apply {
            val r = a.row()
            r.addView(a.label("Auto-dialer: $left ${if (left == 1) "lead" else "leads"} left to call", 15f, Ui.ink, true), LinearLayout.LayoutParams(0, -2, 1f))
            r.addView(a.label("Continue", 14f, Ui.brand, true))
            addView(r)
        }, 12))

        val next = m.followUps.sortedBy { Ist.parse(it.str("dueAt")) ?: 0L }.take(3)
        if (next.isNotEmpty()) {
            more("Next follow-ups") { a.open("follow") }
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
    private fun shortcuts(m: Meta): View {
        val menu = a.menu
        val tiles = ArrayList<View>()
        if (m.sells == true && m.me.optJSONArray("canCreateIn").strings().isNotEmpty()) tiles += Look.tile(a, "Add lead", R.drawable.ic_person_add, Ui.ok) { a.addLead() }
        menu?.home(a.store.pins, 7 - tiles.size).orEmpty().forEach { p -> tiles += Look.tile(a, p.label, Look.icon(p), Look.colour(p.group), if (p.href == "/app/chat") a.chatUnread() else 0) { WebActivity.open(a, p.href, p.label) } }
        tiles += Look.tile(a, "All features", R.drawable.ic_grid_view, Ui.brand) { a.open("menu") }
        return Look.grid(a, tiles)
    }

    /** My attendance today, for people with an employee record: check in or out with one tap. */
    private fun attendance(): View? {
        val j = cards?.optJSONObject("attendance") ?: return null
        val start = Ist.parse(j.str("checkInAt")); val end = Ist.parse(j.str("checkOutAt"))
        val words = if (start == null) "Check in" else if (end == null) "In since ${Ist.time(start)}" else "Out at ${Ist.time(end)}"
        return a.row().apply {
            background = a.pressable(if (start == null) Ui.saffron else 0x26FFFFFF, 20); minimumHeight = a.dp(40); setPadding(a.dp(12), 0, a.dp(14), 0); contentDescription = "My attendance: $words"
            val c = if (start == null) Ui.brandDeep else Color.WHITE
            addView(a.icon(R.drawable.ic_fingerprint, c), LinearLayout.LayoutParams(a.dp(18), a.dp(18)).apply { rightMargin = a.dp(6) })
            addView(a.label(words, 13f, c, true).oneLine())
            setOnClickListener { WebActivity.open(a, "/app/me/attendance", "My attendance") }
        }
    }

    /** The one thing to do now. It continues the green bar on top. */
    private fun hero(m: Meta, now: Long, own: Boolean, first: JSONObject?): View {
        val c = a.vertical().apply { background = Waves(a, 28); setPadding(a.dp(16), a.dp(10), a.dp(16), a.dp(22)) }
        val hour = java.util.Calendar.getInstance(Ist.zone).get(java.util.Calendar.HOUR_OF_DAY)
        val name = a.store.userName.substringBefore(' ')
        val top = a.row()
        val hello = a.vertical()
        hello.addView(a.label((if (hour < 12) "Good morning" else if (hour < 17) "Good afternoon" else "Good evening") + (if (name.isEmpty()) "" else ", $name"), 22f, Color.WHITE, true).oneLine())
        hello.addView(a.gap(a.label(listOf(a.menu?.role ?: (Ist.weekday(now) + ", " + Ist.date(now)), a.store.organization).filter { it.isNotEmpty() }.joinToString(" · "), 14f, Ui.pale).oneLine(), 2))
        top.addView(hello, LinearLayout.LayoutParams(0, -2, 1f))
        // Next to the name, or below it on a narrow phone or with big letters.
        val narrow = a.resources.configuration.let { it.screenWidthDp / it.fontScale < 330 }
        val pill = attendance()
        if (pill != null && !narrow) top.addView(pill, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = a.dp(10) })
        c.addView(top)
        if (pill != null && narrow) c.addView(pill, LinearLayout.LayoutParams(-2, -2).apply { topMargin = a.dp(10) })
        if (a.store.loadSync() == null) return c
        val panel = if (own) calling(m, now) else first?.let(::numbersOf)
        if (panel != null) c.addView(a.gap(panel, 16))
        return c
    }

    /** The numbers of the person's own department, on the green. */
    private fun numbersOf(d: JSONObject): View {
        val box = a.vertical()
        d.optJSONArray("tiles").objects().chunked(2).forEachIndexed { i, pair ->
            box.addView(a.row().apply {
                pair.forEachIndexed { k, t ->
                    addView(a.vertical().apply {
                        background = a.pressable(0x21FFFFFF, 18, 0x2EFFFFFF); setPadding(a.dp(14), a.dp(13), a.dp(10), a.dp(13)); setOnClickListener { WebActivity.open(a, d.optString("href"), null) }
                        val color = when (t.str("tone")) { "bad" -> Color.parseColor("#FFB9AE"); "warn" -> Ui.saffron; "good" -> Color.parseColor("#93F0C4"); else -> Color.WHITE }
                        addView(a.label(t.optString("value"), 25f, color, true).oneLine())
                        addView(a.label(t.optString("label"), 13f, Ui.pale).oneLine())
                    }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (k > 0) leftMargin = a.dp(10) })
                }
                if (pair.size == 1) addView(View(a), LinearLayout.LayoutParams(0, 1, 1f).apply { leftMargin = a.dp(10) })
            }, Ui.lp().apply { if (i > 0) topMargin = a.dp(10) })
        }
        return box
    }

    /** Call everybody who is due. */
    private fun calling(m: Meta, now: Long): View {
        val end = Ist.endOfToday(now)
        val due = m.leads.mapNotNull { l -> Ist.parse(l.str("nextFollowUpAt"))?.takeIf { it <= end }?.let { l to it } }.sortedBy { it.second }
        val late = due.count { it.second < now }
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
        return panel
    }

    /** How many calls were answered as a ring, and the other numbers around it. */
    private fun numbers(s: JSONObject): View {
        val calls = s.optInt("calls"); val connected = s.optInt("connected"); val won = s.optInt("leadsWon")
        fun cell(v: String, n: String, color: Int = Ui.ink) = a.vertical().apply { addView(a.label(v, 20f, color, true).oneLine()); addView(a.label(n, 13f, Ui.muted).oneLine()) }
        val c = a.card()
        val r = a.row()
        r.addView(Ring(a, connected, calls, Ui.brand, Ui.grey, Ui.ink).apply { if (fresh) grow() }, LinearLayout.LayoutParams(a.dp(96), a.dp(96)))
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
