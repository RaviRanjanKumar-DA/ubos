package app.ubos.mobile

import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ListView
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.chip
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.statusTag
import app.ubos.mobile.Ui.tag
import app.ubos.mobile.Ui.tags
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** My leads with search, filters and one-tap calling; "All in UBOS" searches every lead I may see. */
class LeadsTab(a: MainActivity) : Tab(a) {
    private var filter = "today"
    private var stage: String? = null
    private var query = ""
    private var found: List<JSONObject>? = null
    private var searchError: String? = null
    private var asked = 0
    private var ringing: Runnable? = null
    private val rows = Rows()
    private val chips = a.row().apply { setPadding(a.dp(16), 0, a.dp(16), 0) }
    private val chipScroll = HorizontalScrollView(a).apply { isHorizontalScrollBarEnabled = false; addView(chips) }
    private val count = a.label("", 14f, Ui.muted)
    private val callAll = a.quiet("Call all", R.drawable.ic_call) { a.startDialer(rows.items.map { it.getString("id") }) }
    private val hint = FrameLayout(a)
    private val search = Field(a, "", hint = "Search name, number or city")
    private val clear = a.iconButton(R.drawable.ic_close, "Clear search", Ui.muted) { search.value = "" }
    private val list = ListView(a).apply { adapter = rows; divider = null; selector = a.pressable(Color.TRANSPARENT, 0); isVerticalScrollBarEnabled = false }
    override val view: View = a.vertical().apply {
        val head = a.vertical().apply { setBackgroundColor(Color.WHITE); setPadding(0, a.dp(12), 0, a.dp(12)) }
        head.addView(search, Ui.lp().apply { leftMargin = a.dp(16); rightMargin = a.dp(16) })
        head.addView(chipScroll, Ui.lp().apply { topMargin = a.dp(10) })
        addView(head)
        addView(a.divider())
        addView(a.row().apply { setPadding(a.dp(16), 0, a.dp(4), 0); addView(count, LinearLayout.LayoutParams(0, -2, 1f)); addView(callAll) })
        addView(FrameLayout(a).apply { addView(list); addView(hint) }, LinearLayout.LayoutParams(-1, 0, 1f))
    }

    init {
        search.leading(R.drawable.ic_search)
        search.trailing(clear)
        search.trailing(a.iconButton(R.drawable.ic_person_add, "Add a lead", Ui.brand) { a.addLead() })
        clear.visibility = View.INVISIBLE
        search.edit.imeOptions = EditorInfo.IME_ACTION_SEARCH
        search.edit.changed { t ->
            query = t; clear.visibility = if (t.isEmpty()) View.INVISIBLE else View.VISIBLE
            if (filter == "server") { found = null; searchSoon() }
            fill()
        }
        search.edit.setOnEditorActionListener { _, _, _ -> if (filter == "server") searchServer(); a.getSystemService(android.view.inputmethod.InputMethodManager::class.java).hideSoftInputFromWindow(search.windowToken, 0); true }
    }

    fun showStage(id: String) { filter = "mine"; stage = id; found = null; search.value = "" }

    override fun draw() { drawChips(); fill() }

    private fun choose(f: String) { filter = f; found = null; draw(); list.setSelection(0); if (f == "server") searchServer() }

    private fun drawChips() {
        val m = a.meta()
        chips.removeAllViews()
        fun add(v: View) = chips.addView(v, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = a.dp(8) })
        for ((k, n) in listOf("today" to "Due today", "overdue" to "Overdue", "new" to "Not called", "mine" to "All mine")) {
            add(a.chip(n + " " + m.leads.count { keep(it, k) }, filter == k) { choose(k) })
        }
        val st = m.allOpenStages()
        add(a.chip(st.firstOrNull { it.first == stage }?.second ?: "Stage", stage != null, R.drawable.ic_expand_more) {
            a.pick("Show leads in stage", listOf("Any stage") + st.map { it.second }, st.indexOfFirst { it.first == stage } + 1) { i -> stage = if (i == 0) null else st[i - 1].first; found = null; draw(); if (filter == "server") searchServer() }
        })
        add(a.chip("Search all of UBOS", filter == "server") { choose("server") })
        // The chosen filter is brought into sight.
        chipScroll.post { (0 until chips.childCount).map(chips::getChildAt).firstOrNull { it.isSelected }?.let { c -> if (c.right > chipScroll.scrollX + chipScroll.width || c.left < chipScroll.scrollX) chipScroll.smoothScrollTo(c.left - a.dp(16), 0) } }
    }

    private fun keep(l: JSONObject, f: String): Boolean {
        val now = System.currentTimeMillis()
        val due = Ist.parse(l.str("nextFollowUpAt"))
        return when (f) {
            "today" -> due != null && due <= Ist.endOfToday(now)
            "overdue" -> due != null && due < now
            "new" -> l.str("lastDisposition") == null && l.str("lastActivityAt") == null
            else -> true
        }
    }

    /** While typing, the server is asked once the person pauses, not at every letter. */
    private fun searchSoon() { ringing?.let(view::removeCallbacks); ringing = Runnable { searchServer() }.also { view.postDelayed(it, 500) } }

    private fun searchServer() {
        ringing?.let(view::removeCallbacks)
        val mine = ++asked
        searchError = null
        val q = query; val s = stage
        a.work({ Crm(a).search(q, s, true) }, { if (mine == asked) { searchError = it; fill() } }) { if (mine == asked) { found = it; fill() } }
        fill()
    }

    private fun fill() {
        val m = a.meta()
        val q = query.trim().lowercase()
        val digits = q.filter { it.isDigit() }
        val server = filter == "server"
        rows.items = if (server) found ?: emptyList() else m.leads.filter { l ->
            keep(l, filter) && (stage == null || l.str("stageId") == stage) && (q.isEmpty() || l.optString("name").lowercase().contains(q) ||
                (digits.length >= 3 && l.optString("phoneDisplay").filter { it.isDigit() }.contains(digits)) || (l.str("city")?.lowercase()?.contains(q) ?: false))
        }.let { r -> if (filter == "today" || filter == "overdue") r.sortedBy { Ist.parse(it.str("nextFollowUpAt")) } else r }
        rows.notifyDataSetChanged()
        val n = rows.items.size
        count.text = if (n == 1) "1 lead" else "$n leads"
        callAll.visibility = if (n > 0) View.VISIBLE else View.INVISIBLE
        hint.removeAllViews()
        val everywhere = "Search all of UBOS"
        when {
            n > 0 -> {}
            server && searchError != null -> { count.text = ""; hint.addView(a.empty(R.drawable.ic_cloud_off, "Search did not work", searchError!!, "Try again") { searchServer() }) }
            (server && found == null) || a.store.loadSync() == null -> { count.text = if (server) "Searching…" else "Loading…"; hint.addView((if (server) a.loading(5) else a.nothingYet()).apply { setPadding(a.dp(16), 0, a.dp(16), 0) }) }
            server -> hint.addView(a.empty(R.drawable.ic_search_off, "No lead found", "Check the spelling or search by mobile number."))
            q.isNotEmpty() -> hint.addView(a.empty(R.drawable.ic_search_off, "No match in this list", "Look for “${query.trim()}” in every lead you may see.", everywhere) { choose("server") })
            filter == "today" -> hint.addView(a.empty(R.drawable.ic_event_available, "Nothing due today", "All follow-ups for today are done.", "Show all my leads") { choose("mine") })
            filter == "overdue" -> hint.addView(a.empty(R.drawable.ic_check_circle, "Nothing overdue", "You have not missed any follow-up."))
            stage != null -> hint.addView(a.empty(R.drawable.ic_people, "No leads in this stage", "Choose another stage to see more.", "Any stage") { stage = null; draw() })
            filter == "new" -> hint.addView(a.empty(R.drawable.ic_check_circle, "Every lead has been called", "New leads will appear here."))
            else -> hint.addView(a.empty(R.drawable.ic_people, "No leads yet", "Leads given to you appear here by themselves.", "Add a lead") { a.addLead() })
        }
    }

    private inner class Rows : BaseAdapter() {
        var items: List<JSONObject> = emptyList()
        override fun getCount() = items.size
        override fun getItem(p: Int) = items[p]
        override fun getItemId(p: Int) = p.toLong()
        override fun getView(p: Int, old: View?, parent: ViewGroup): View = a.vertical().apply { addView(lead(items[p])); addView(a.divider()) }
    }

    private fun lead(l: JSONObject): View {
        val id = l.getString("id")
        val r = a.row().apply { background = a.pressable(Color.WHITE, 0); gravity = Gravity.TOP; setPadding(a.dp(16), a.dp(14), a.dp(12), a.dp(14)); setOnClickListener { a.openLead(id) } }
        r.addView(a.avatar(l.optString("name")))
        val t = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(8), 0) }
        t.addView(a.label(l.optString("name"), 16f, Ui.ink, true).oneLine())
        val sub = listOfNotNull(l.str("phoneDisplay"), l.str("city")).joinToString(" · ")
        if (sub.isNotEmpty()) t.addView(a.gapped(a.label(sub, 14f, Ui.muted).oneLine(), 1))
        val marks = listOfNotNull(l.str("stage")?.let { a.tag(it) }, l.str("status")?.let { a.statusTag(it) }, l.str("lastDisposition")?.let { a.tag(Words.pretty(it), Ui.muted, Ui.grey) })
        if (marks.isNotEmpty()) t.addView(a.gapped(a.tags(marks), 7))
        Ist.parse(l.str("nextFollowUpAt"))?.let { t.addView(a.gapped(a.dueLine(it, System.currentTimeMillis()), 7)) }
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        l.str("dialNumber")?.let { n -> r.addView(a.iconButton(R.drawable.ic_call, "Call ${l.optString("name")}", Color.WHITE, Ui.brand) { a.placeCall(n, id) }, LinearLayout.LayoutParams(a.dp(48), a.dp(48))) }
        return r
    }
}

fun <V : View> android.content.Context.gapped(v: V, top: Int): V = with(Ui) { gap(v, top) }

/** A clock and when the follow-up is due: red with how late it is, or green with the time. */
fun android.content.Context.dueLine(due: Long, now: Long, note: String? = null): View = with(Ui) {
    val late = due < now
    val color = if (late) bad else brand
    row().apply {
        addView(icon(R.drawable.ic_schedule, color), LinearLayout.LayoutParams(dp(16), dp(16)).apply { rightMargin = dp(5) })
        addView(label((if (late) Ist.late(due, now) + " · " + (if (now - due < 86_400_000L) Ist.near(due, now).removePrefix("Today, ") else Ist.date(due)) else Ist.near(due, now)) + (note?.let { " · $it" } ?: ""), 13f, color, true).oneLine())
    }
}
