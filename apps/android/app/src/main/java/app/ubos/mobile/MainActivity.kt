package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ScrollView
import android.widget.TextView
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.chip
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.input
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pick
import app.ubos.mobile.Ui.pill
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.stat
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.work
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * The app's home, with five tabs like a telecalling CRM: Home (my numbers), Leads, Follow-ups, Calls and More.
 * Syncs every 10 seconds while open; calls made from here are captured, matched to the lead and asked for an outcome.
 */
class MainActivity : Activity() {
    private lateinit var store: Store
    private lateinit var queue: Queue
    private lateinit var status: TextView
    private lateinit var chat: TextView
    private lateinit var banner: View
    private lateinit var body: FrameLayout
    private val navs = ArrayList<Pair<TextView, String>>()
    private var tab = "home"
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable { override fun run() { refresh(); handler.postDelayed(this, 10_000) } }
    private var opening = false
    private var front = false

    // Leads tab state
    private var leadFilter = "today"
    private var stageFilter: String? = null
    private var query = ""
    private var serverRows: List<JSONObject>? = null
    private val leadAdapter = Rows()
    // Home tab state
    private var range = "today"
    private var stats: JSONObject? = null
    // Calls tab state
    private var calls: List<JSONObject>? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this); queue = Queue(this)
        if (store.token == null || store.expired()) { signOut(); return }
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val head = column(14).apply { setBackgroundColor(Ui.brand) }
        val top = row()
        top.addView(label(store.organization.ifEmpty { "UBOS" }, 18f, Color.WHITE, true), LinearLayout.LayoutParams(0, -2, 1f))
        top.addView(label("+ Lead", 14f, Color.WHITE, true).apply { setPadding(dp(10), dp(4), dp(4), dp(4)); setOnClickListener { addLead() } })
        head.addView(top)
        status = label("", 13f, Color.parseColor("#D5E8E1"))
        head.addView(gap(status, 2))
        chat = label("", 13f, Color.WHITE, true).apply { visibility = View.GONE; setPadding(0, dp(6), 0, 0) }
        head.addView(chat)
        root.addView(head)
        banner = outline("Allow calling and call log") { askPermissions() }
        root.addView(banner, Ui.lp().apply { setMargins(dp(12), dp(10), dp(12), 0) })
        body = FrameLayout(this)
        root.addView(body, LinearLayout.LayoutParams(-1, 0, 1f))
        val nav = row().apply { setBackgroundColor(Color.WHITE); setPadding(0, dp(4), 0, dp(4)) }
        for ((key, name) in listOf("home" to "Home", "leads" to "Leads", "follow" to "Follow-ups", "calls" to "Calls", "more" to "More")) {
            val v = label(name, 13f, Ui.muted, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(10), 0, dp(10)); setOnClickListener { tab = key; render() } }
            navs += v to key
            nav.addView(v, LinearLayout.LayoutParams(0, -2, 1f))
        }
        root.addView(nav)
        show(root)
        askPermissions()
        dialFrom(intent)
        render()
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); dialFrom(i) }

    /** Only our own notification may start a call: other apps can open this screen too, but do not know the key. */
    private fun dialFrom(i: Intent) { if (i.getStringExtra("key") == store.installId) i.getStringExtra("dial")?.let { placeCall(it, "") } }

    private val needed: Array<String> get() = buildList {
        add(Manifest.permission.CALL_PHONE); add(Manifest.permission.READ_CALL_LOG); add(Manifest.permission.READ_PHONE_STATE)
        if (Build.VERSION.SDK_INT >= 33) { add(Manifest.permission.POST_NOTIFICATIONS); add(Manifest.permission.READ_MEDIA_AUDIO) } else add(Manifest.permission.READ_EXTERNAL_STORAGE)
    }.toTypedArray()
    private fun askPermissions() { val m = needed.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }; if (m.isNotEmpty()) requestPermissions(m.toTypedArray(), 1) }
    private fun updateBanner() { banner.visibility = if (checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED && checkSelfPermission(Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED) View.GONE else View.VISIBLE }
    override fun onRequestPermissionsResult(c: Int, p: Array<out String>, g: IntArray) { updateBanner(); refresh() }

    override fun onResume() {
        super.onResume(); front = true; shown = this; opening = false
        if (store.token == null || store.expired()) { signOut(); return }
        updateBanner(); header(); render(); handler.post(tick)
        if (tab == "home") loadStats()
    }
    override fun onPause() { super.onPause(); front = false; shown = null; handler.removeCallbacks(tick) }

    private fun refresh() {
        thread {
            var problem: String? = null
            val first = store.lastSync == 0L
            var dial: org.json.JSONArray? = null
            try { dial = Sync(this).all() }
            catch (e: ApiError) { problem = e.message; if (e.code == "DEVICE_REVOKED") { runOnUiThread { signOut() }; return@thread } }
            catch (_: Exception) { problem = "No connection. Calls are saved on this phone." }
            runOnUiThread {
                if (!front) return@runOnUiThread // a pass that finished after another screen opened
                header(problem)
                // Home is drawn before the first sync has brought the leads, so it is drawn again then (not every time: it would jump).
                if (tab == "leads" || tab == "follow" || (first && tab == "home")) render()
                val next = queue.nextOutcome()
                if (next != null && !opening) { opening = true; startActivity(Intent(this, OutcomeActivity::class.java).putExtra("id", next.externalId)) }
                else if (dial != null && dial!!.length() > 0) { val d = dial!!.getJSONObject(0); placeCall(d.getString("number"), d.optString("leadId")) }
            }
        }
    }

    private fun header(problem: String? = null) {
        val s = store.loadSync()
        val waiting = queue.waitingCount()
        status.text = "${store.userName} · " + (problem ?: if (waiting > 0) "$waiting ${if (waiting == 1) "call" else "calls"} waiting to sync" else if (store.lastSync > 0) "Synced ${Ist.time(store.lastSync)}" else "Syncing…")
        // Team chat: unread messages from colleagues; a tap opens the chat in the browser.
        val c = s?.optJSONObject("chat")
        val unread = c?.optInt("unread", 0) ?: 0
        val mentions = c?.optInt("mentions", 0) ?: 0
        chat.visibility = if (unread > 0) View.VISIBLE else View.GONE
        chat.text = "Team chat: $unread unread" + (if (mentions > 0) " · $mentions for you" else "") + "  ›"
        val url = c?.optString("url", "") ?: ""
        chat.setOnClickListener { if (url.startsWith("http")) runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }
    }

    private fun render() {
        navs.forEach { (v, key) -> v.setTextColor(if (key == tab) Ui.brand else Ui.muted); v.background = if (key == tab) round(Ui.soft, 10) else null }
        body.removeAllViews()
        body.addView(when (tab) { "home" -> home(); "leads" -> leads(); "follow" -> follow(); "calls" -> callsTab(); else -> more() })
    }

    private fun meta() = Meta(store.loadSync())
    private fun scroll(v: View) = ScrollView(this).apply { addView(v); isFillViewport = true }

    // ── Home ──

    private fun loadStats(): Unit = work({ Crm(this).stats(range) }, { }) { stats = it; if (tab == "home") render() }

    private fun home(): View {
        val m = meta()
        val box = column(14)
        val chips = row()
        for ((k, n) in listOf("today" to "Today", "week" to "7 days", "month" to "30 days")) chips.addView(chip(n, range == k) { range = k; stats = null; render(); loadStats() }, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(6) })
        box.addView(chips)
        val s = stats
        if (s == null) box.addView(gap(label("Loading your numbers…", 14f, Ui.muted), 16))
        else {
            box.addView(section("CALLS"))
            box.addView(grid(listOf(
                stat("${s.optInt("calls")}", "Calls"), stat("${s.optInt("connected")}", "Connected", Ui.ok),
                stat(Ui.duration(s.optInt("talkSec")), "Talk time"), stat("${s.optInt("uniqueLeads")}", "Leads called"),
            )))
            box.addView(section("FOLLOW-UPS AND LEADS"))
            box.addView(grid(listOf(
                stat("${s.optInt("followUpsDueToday")}", "Due by tonight"), stat("${s.optInt("followUpsOverdue")}", "Overdue", if (s.optInt("followUpsOverdue") > 0) Ui.bad else Ui.ink),
                stat("${s.optInt("leadsAdded")}", "Leads added"), stat("${s.optInt("leadsWon")}", "Won", Ui.ok),
            )))
            val days = s.optJSONArray("byDay").objects()
            if (days.size > 1) {
                box.addView(section("CALLS BY DAY"))
                val max = days.maxOf { it.optInt("calls") }.coerceAtLeast(1)
                for (d in days) box.addView(bar(d.optString("day").takeLast(5), d.optInt("calls"), max, "${d.optInt("calls")} (${d.optInt("connected")} connected)"))
            }
            val pipe = s.optJSONArray("pipeline").objects()
            if (pipe.isNotEmpty()) {
                box.addView(section("MY LEADS BY STAGE"))
                val max = pipe.maxOf { it.optInt("count") }.coerceAtLeast(1)
                for (p in pipe) box.addView(bar(p.optString("stage"), p.optInt("count"), max, "${p.optInt("count")}"))
            }
        }
        val due = dueToday(m)
        box.addView(section("TODAY"))
        box.addView(primary(if (due.isEmpty()) "No follow-ups due. Dial all my leads" else "Start auto-dialer: ${due.size} due today") {
            val ids = (if (due.isEmpty()) m.leads else due).map { it.getString("id") }
            if (ids.isEmpty()) toast("No leads to call yet.") else startDialer(ids)
        })
        box.addView(gap(outline("Add a lead") { addLead() }, 8))
        return scroll(box)
    }

    private fun grid(items: List<View>): View {
        val g = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        items.chunked(2).forEach { pair ->
            val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            pair.forEachIndexed { i, v -> r.addView(v, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i == 1) leftMargin = dp(8) }) }
            g.addView(r, Ui.lp().apply { bottomMargin = dp(8) })
        }
        return g
    }

    private fun bar(name: String, value: Int, max: Int, caption: String): View {
        val r = row().apply { setPadding(0, dp(3), 0, dp(3)) }
        r.addView(label(name, 13f, Ui.ink).apply { maxLines = 1 }, LinearLayout.LayoutParams(dp(110), -2))
        val track = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        track.addView(View(this).apply { background = round(Ui.brand, 4) }, LinearLayout.LayoutParams(0, dp(12), value.toFloat().coerceAtLeast(0.02f)))
        track.addView(View(this), LinearLayout.LayoutParams(0, dp(12), (max - value).toFloat().coerceAtLeast(0f)))
        r.addView(track, LinearLayout.LayoutParams(0, -2, 1f))
        r.addView(label(caption, 12f, Ui.muted).apply { setPadding(dp(8), 0, 0, 0) })
        return r
    }

    // ── Leads ──

    private fun dueAt(l: JSONObject) = Ist.parse(l.str("nextFollowUpAt"))
    private fun dueToday(m: Meta) = m.leads.filter { l -> dueAt(l)?.let { it <= Ist.endOfToday(System.currentTimeMillis()) } ?: false }

    private fun leads(): View {
        val m = meta()
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val search = input("Search name, number or city").apply { setText(query); setSelection(query.length) }
        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) { query = s.toString(); if (leadFilter == "server") serverRows = null; fillLeads() }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}; override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        search.setOnEditorActionListener { _, _, _ -> if (leadFilter == "server") searchServer(); false }
        box.addView(search, Ui.lp().apply { setMargins(dp(12), dp(10), dp(12), dp(4)) })
        val chips = row().apply { setPadding(dp(12), dp(4), dp(12), dp(4)) }
        val stageName = stageFilter?.let { id -> m.allOpenStages().firstOrNull { it.first == id }?.second }
        for ((k, n) in listOf("today" to "Due today", "overdue" to "Overdue", "new" to "Not called", "mine" to "All mine", "server" to "Search all")) {
            chips.addView(chip(n, leadFilter == k) { leadFilter = k; serverRows = null; render(); if (k == "server") searchServer() }, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(6) })
        }
        chips.addView(chip(stageName ?: "Stage ▾", stageFilter != null) {
            val st = m.allOpenStages()
            pick("Show stage", listOf("Any stage") + st.map { it.second }) { i -> stageFilter = if (i == 0) null else st[i - 1].first; serverRows = null; render(); if (leadFilter == "server") searchServer() }
        })
        box.addView(HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(chips) })
        val actions = row().apply { setPadding(dp(12), dp(4), dp(12), dp(4)) }
        val count = label("", 13f, Ui.muted)
        actions.addView(count, LinearLayout.LayoutParams(0, -2, 1f))
        actions.addView(label("Dial these ›", 14f, Ui.brand, true).apply { setPadding(dp(8), dp(6), 0, dp(6)); setOnClickListener { val ids = leadAdapter.items.map { it.getString("id") }; if (ids.isEmpty()) toast("No leads in this list.") else startDialer(ids) } })
        box.addView(actions)
        val list = ListView(this).apply { adapter = leadAdapter; divider = null; clipToPadding = false; setPadding(dp(12), dp(2), dp(12), dp(16)) }
        box.addView(list, LinearLayout.LayoutParams(-1, 0, 1f))
        leadCount = count
        fillLeads()
        return box
    }
    private var leadCount: TextView? = null

    private fun searchServer() {
        work({ Crm(this).search(query, stageFilter, true) }) { serverRows = it; if (tab == "leads") fillLeads() }
    }

    private fun fillLeads() {
        val m = meta()
        val now = System.currentTimeMillis()
        val end = Ist.endOfToday(now)
        val q = query.trim().lowercase()
        val qd = q.filter { it.isDigit() }
        val source = if (leadFilter == "server") serverRows ?: emptyList() else m.leads
        leadAdapter.items = source.filter { l ->
            val due = dueAt(l)
            val keep = when (leadFilter) {
                "today" -> due != null && due <= end
                "overdue" -> due != null && due < now
                "new" -> l.str("lastDisposition") == null && l.str("lastActivityAt") == null
                else -> true
            }
            keep && (stageFilter == null || l.str("stageId") == stageFilter) && (leadFilter == "server" || q.isEmpty() || l.optString("name").lowercase().contains(q) || (qd.length >= 3 && l.optString("phoneDisplay").filter { it.isDigit() }.contains(qd)) || (l.str("city")?.lowercase()?.contains(q) ?: false))
        }
        leadAdapter.notifyDataSetChanged()
        leadCount?.text = if (leadFilter == "server" && serverRows == null) "Searching…" else "${leadAdapter.items.size} leads"
    }

    inner class Rows : BaseAdapter() {
        var items: List<JSONObject> = emptyList()
        override fun getCount() = items.size + (if (items.isEmpty()) 1 else 0)
        override fun getItem(p: Int) = items.getOrNull(p)
        override fun getItemId(p: Int) = p.toLong()
        override fun getView(p: Int, old: View?, parent: ViewGroup): View {
            val c = this@MainActivity
            if (items.isEmpty()) return c.label(when (leadFilter) { "today" -> "No follow-ups due today."; "overdue" -> "Nothing overdue."; "server" -> "Type a name or number and press search."; else -> "No leads here." }, 14f, Ui.muted).apply { gravity = Gravity.CENTER; setPadding(0, c.dp(40), 0, 0) }
            return LinearLayout(c).apply { orientation = LinearLayout.VERTICAL; setPadding(0, 0, 0, c.dp(8)); addView(leadCard(items[p])) }
        }
    }

    fun leadCard(l: JSONObject): View {
        val card = row().apply { background = round(Color.WHITE, 12, Ui.line); setPadding(dp(14), dp(12), dp(10), dp(12)); setOnClickListener { openLead(l.getString("id")) } }
        val text = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        text.addView(label(l.optString("name"), 16f, Ui.ink, true).apply { maxLines = 1 })
        val sub = listOfNotNull(l.str("phoneDisplay"), l.str("city")).joinToString(" · ")
        if (sub.isNotEmpty()) text.addView(label(sub, 13f, Ui.muted).apply { maxLines = 1 })
        val tags = row().apply { setPadding(0, dp(4), 0, 0) }
        l.str("stage")?.let { tags.addView(pill(it), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
        l.str("status")?.let { tags.addView(pill(it, Ui.warn, Ui.warnBg), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
        l.str("lastDisposition")?.let { tags.addView(pill(it.replace('_', ' '), Ui.muted, Ui.bg)) }
        if (tags.childCount > 0) text.addView(tags)
        dueAt(l)?.let { d -> val late = d < System.currentTimeMillis(); text.addView(label((if (late) "Overdue: " else "Follow-up: ") + Ist.dateTime(d), 13f, if (late) Ui.bad else Ui.brand)) }
        card.addView(text, LinearLayout.LayoutParams(0, -2, 1f))
        val num = l.str("dialNumber")
        if (num != null) card.addView(primary("Call") { placeCall(num, l.getString("id")) }, LinearLayout.LayoutParams(dp(72), dp(44)))
        return card
    }

    // ── Follow-ups and tasks ──

    private fun follow(): View {
        val m = meta()
        val box = column(14)
        val now = System.currentTimeMillis()
        val end = Ist.endOfToday(now)
        val fus = m.followUps.sortedBy { Ist.parse(it.str("dueAt")) ?: 0L }
        val overdue = fus.filter { (Ist.parse(it.str("dueAt")) ?: 0L) < now }
        val today = fus.filter { val d = Ist.parse(it.str("dueAt")) ?: 0L; d in now..end }
        val later = fus.filter { (Ist.parse(it.str("dueAt")) ?: 0L) > end }
        if (fus.isNotEmpty()) box.addView(primary("Call all ${overdue.size + today.size} due now") {
            val ids = (overdue + today).mapNotNull { it.str("leadId") }.distinct()
            if (ids.isEmpty()) toast("Nothing due right now.") else startDialer(ids)
        })
        fun group(title: String, items: List<JSONObject>, color: Int) {
            if (items.isEmpty()) return
            box.addView(section("$title (${items.size})"))
            for (f in items) box.addView(followCard(f, m, color), Ui.lp().apply { bottomMargin = dp(8) })
        }
        group("OVERDUE", overdue, Ui.bad); group("TODAY", today, Ui.brand); group("TOMORROW", later, Ui.muted)
        val tasks = m.tasks
        if (tasks.isNotEmpty()) {
            box.addView(section("TASKS (${tasks.size})"))
            for (t in tasks) {
                val c = card()
                val top = row()
                val txt = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                txt.addView(label(t.optString("title"), 15f, Ui.ink, true))
                val due = Ist.parse(t.str("dueAt"))
                txt.addView(label(t.optString("type").replaceFirstChar { it.uppercase() } + (due?.let { " · " + Ist.dateTime(it) } ?: "") + (m.lead(t.str("leadId"))?.let { " · " + it.optString("name") } ?: ""), 13f, if ((due ?: 0L) < now) Ui.bad else Ui.muted))
                top.addView(txt, LinearLayout.LayoutParams(0, -2, 1f))
                top.addView(outline("Done") { work({ Crm(this).taskDone(t.getString("id")) }) { toast("Task done"); refresh() } }, LinearLayout.LayoutParams(dp(76), dp(42)))
                c.addView(top)
                t.str("leadId")?.let { id -> c.setOnClickListener { openLead(id) } }
                box.addView(c, Ui.lp().apply { bottomMargin = dp(8) })
            }
        }
        if (fus.isEmpty() && tasks.isEmpty()) box.addView(gap(label("No follow-ups or tasks due before tomorrow night.", 14f, Ui.muted).apply { gravity = Gravity.CENTER }, 40))
        return scroll(box)
    }

    private fun followCard(f: JSONObject, m: Meta, color: Int): View {
        val lead = m.lead(f.str("leadId"))
        val c = card()
        val top = row()
        val txt = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        txt.addView(label(lead?.optString("name") ?: "Lead", 15f, Ui.ink, true))
        txt.addView(label(Ist.dateTime(Ist.parse(f.str("dueAt")) ?: 0L) + (lead?.str("stage")?.let { " · $it" } ?: ""), 13f, color))
        f.str("note")?.let { txt.addView(label(it, 13f, Ui.muted)) }
        top.addView(txt, LinearLayout.LayoutParams(0, -2, 1f))
        lead?.str("dialNumber")?.let { n -> top.addView(primary("Call") { placeCall(n, lead.getString("id")) }, LinearLayout.LayoutParams(dp(66), dp(42))) }
        c.addView(top)
        val acts = row().apply { setPadding(0, dp(6), 0, 0) }
        acts.addView(label("Mark done", 13f, Ui.brand, true).apply { setPadding(0, dp(4), dp(16), dp(4)); setOnClickListener { work({ Crm(this@MainActivity).followUpDone(f.getString("id"), "Done") }) { toast("Follow-up done"); refresh() } } })
        acts.addView(label("Open lead", 13f, Ui.brand, true).apply { setPadding(0, dp(4), 0, dp(4)); setOnClickListener { f.str("leadId")?.let(::openLead) } })
        c.addView(acts)
        return c
    }

    // ── Calls ──

    private fun callsTab(): View {
        val box = column(14)
        val waiting = queue.unsynced(100)
        if (waiting.isNotEmpty()) {
            box.addView(section("WAITING TO SYNC (${waiting.size})"))
            for (c in waiting) box.addView(callCard(c.leadId, meta().lead(c.leadId)?.optString("name") ?: c.number, c.direction, c.startedAt, c.talkSec, c.answered, c.disposition, "On this phone"), Ui.lp().apply { bottomMargin = dp(8) })
        }
        box.addView(section("MY CALLS, LAST 7 DAYS"))
        val list = calls
        if (list == null) { box.addView(label("Loading…", 14f, Ui.muted)); work({ Crm(this).calls(7) }) { calls = it; if (tab == "calls") render() } }
        else if (list.isEmpty()) box.addView(label("No calls yet. Calls with your customers appear here a moment after they end.", 14f, Ui.muted))
        else for (c in list) {
            val rec = when (c.str("recording")) { "ready", "link" -> "Recording saved"; "uploading" -> "Recording uploading"; else -> null }
            box.addView(callCard(c.str("leadId"), c.str("name") ?: c.str("phoneDisplay") ?: "Unknown", c.optString("direction"), Ist.parse(c.str("startedAt")) ?: 0L, c.optInt("talkSec"), c.optBoolean("answered"), c.str("disposition"), rec), Ui.lp().apply { bottomMargin = dp(8) })
        }
        box.addView(gap(outline("Refresh") { calls = null; render() }, 8))
        return scroll(box)
    }

    private fun callCard(leadId: String?, name: String, direction: String, at: Long, talk: Int, answered: Boolean, disposition: String?, note: String?): View {
        val c = card()
        val r = row()
        r.addView(label(if (direction == "outbound") "↗" else "↙", 20f, if (answered) Ui.ok else Ui.bad, true).apply { setPadding(0, 0, dp(10), 0) })
        val t = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        t.addView(label(name, 15f, Ui.ink, true).apply { maxLines = 1 })
        t.addView(label(Ist.dateTime(at) + " · " + (if (answered) Ui.duration(talk) else "Not answered") + (disposition?.let { " · " + it.replace('_', ' ') } ?: ""), 13f, Ui.muted))
        note?.let { t.addView(label(it, 12f, Ui.brand)) }
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        c.addView(r)
        if (leadId != null) c.setOnClickListener { openLead(leadId) }
        return c
    }

    // ── More ──

    private fun more(): View {
        val m = meta()
        val box = column(14)
        box.addView(label(store.userName, 18f, Ui.ink, true))
        box.addView(label(store.organization + " · " + store.server.removePrefix("https://").removePrefix("http://"), 13f, Ui.muted))
        box.addView(section("AUTO-DIALER"))
        box.addView(outline("Pause between calls: ${store.dialerGapSec} seconds") {
            val opts = listOf(3, 5, 10, 15, 30)
            pick("Pause between calls", opts.map { "$it seconds" }) { i -> store.dialerGapSec = opts[i]; render() }
        })
        box.addView(section("MESSAGE TEMPLATES"))
        val tpl = m.templates("whatsapp") + m.templates("sms")
        if (tpl.isEmpty()) box.addView(label("No WhatsApp or SMS templates yet. Add them in UBOS on the web.", 13f, Ui.muted))
        for (t in tpl) {
            val c = card()
            c.addView(label((if (t.optString("channel") == "sms") "SMS · " else "WhatsApp · ") + t.optString("name"), 14f, Ui.ink, true))
            c.addView(label(t.optString("body").take(160), 13f, Ui.muted))
            box.addView(c, Ui.lp().apply { bottomMargin = dp(6) })
        }
        box.addView(section("CALL SYNC"))
        box.addView(label("Only calls with numbers that belong to a customer or lead in UBOS are synced, with their recordings. Personal calls stay on this phone.", 13f, Ui.muted))
        box.addView(gap(outline("Sync now") { toast("Syncing…"); refresh() }, 8))
        box.addView(gap(outline("Allow calling, call log and recordings") { askPermissions() }, 8))
        box.addView(section("NOTIFICATIONS"))
        box.addView(label(if (store.pushReady) "New leads, messages and calls to dial arrive at once." else "New leads and messages arrive at the next background sync, about every 15 minutes.", 13f, Ui.muted))
        box.addView(gap(outline("Notification settings") { startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)) }, 8))
        box.addView(section("PHONE"))
        box.addView(label(if (store.signedInUntil > 0) "Signed in until " + Ist.dateTime(store.signedInUntil) + " (remember my login was off)" else "Stays signed in on this phone", 13f, Ui.muted))
        box.addView(gap(outline("Log out") {
            android.app.AlertDialog.Builder(this).setTitle("Log out of UBOS?").setMessage("Calls stop reaching UBOS until you log in again.").setNegativeButton("Go back", null)
                .setPositiveButton("Log out") { _, _ -> signOut() }.show()
        }, 8))
        box.addView(gap(label("UBOS phone app $APP_VERSION", 12f, Ui.muted), 16))
        return scroll(box)
    }

    // ── Actions ──

    /** Ends this phone's sign-in on the server too (best effort), then shows the login screen. */
    private fun signOut() {
        Sync(applicationContext).signOut()
        startActivity(Intent(this, LoginActivity::class.java)); finish()
    }

    companion object {
        @Volatile private var shown: MainActivity? = null
        /** A push arrived: if this screen is open it syncs at once. */
        fun wake(): Boolean { val a = shown ?: return false; a.runOnUiThread { a.refresh() }; return true }
    }

    private fun openLead(id: String) = startActivity(Intent(this, LeadActivity::class.java).putExtra("id", id))
    private fun addLead() {
        if (meta().me.optJSONArray("canCreateIn").strings().isEmpty()) { toast("You cannot add leads. Ask your admin."); return }
        startActivity(Intent(this, AddLeadActivity::class.java))
    }
    private fun startDialer(ids: List<String>) = startActivity(Intent(this, DialerActivity::class.java).putStringArrayListExtra("ids", ArrayList(ids)))

    private fun placeCall(number: String, leadId: String) {
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) { askPermissions(); return }
        store.dialNumber = Phones.key(number); store.dialLead = leadId
        startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number")))
    }
}


