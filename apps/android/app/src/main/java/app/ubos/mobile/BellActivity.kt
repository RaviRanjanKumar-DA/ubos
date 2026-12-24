package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.notice
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** The bell of the website: new leads, reminders, mentions and tasks, newest first. */
class BellActivity : Activity() {
    private lateinit var box: LinearLayout
    private lateinit var all: Btn
    private var items: List<JSONObject>? = null
    private var failed: String? = null
    private val read = HashSet<String>()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val s = Store(this)
        if (s.token == null) { finish(); return }
        menu = Web(this).keptMenu()
        items = s.kept("bell")?.let { runCatching { mine(JSONObject(it)) }.getOrNull() }
        all = quiet("Mark all read") { work(all, { Web(this).post("/api/v1/notifications/read", JSONObject().put("all", true)) }) { items?.forEach { n -> read += n.getString("id") }; draw(); load() } }
        box = vertical().apply { setPadding(dp(16), dp(4), dp(16), dp(24)) }
        show(topBar("Notifications", all), scroll(box))
        draw()
    }

    override fun onResume() { super.onResume(); if (!isFinishing) load() }

    private fun load() = work({ Web(this).get("/api/v1/notifications") }, { failed = it; draw() }) { failed = null; items = mine(it); Store(this).keep("bell", it.toString()); draw() }

    private var menu: SiteMenu? = null
    /** Leaves out notices about pages the role does not open. A task given to this person is theirs all the same. */
    private fun mine(j: JSONObject) = j.optJSONArray("items").objects().filter { it.optString("type") == "task" || menu?.shut(it.str("link")) != true }

    private fun unread(n: JSONObject) = n.str("readAt") == null && n.getString("id") !in read

    private fun draw() {
        val l = items
        box.removeAllViews()
        all.visibility = if (l.orEmpty().any(::unread)) View.VISIBLE else View.GONE
        failed?.let { if (!l.isNullOrEmpty()) box.addView(gap(notice(R.drawable.ic_cloud_off, it, "Retry") { load() }, 12)) }
        when {
            l == null && failed != null -> box.addView(empty(R.drawable.ic_cloud_off, "Notifications could not be loaded", failed!!, "Try again") { failed = null; draw(); load() })
            l == null -> box.addView(gap(loading(5), 12))
            l.isEmpty() -> box.addView(empty(R.drawable.ic_notifications, "Nothing yet", "Reminders, messages, mentions and tasks show up here."))
            else -> {
                val now = System.currentTimeMillis()
                l.groupBy { Ist.dayName(Ist.parse(it.str("createdAt")) ?: 0L, now) }.forEach { (day, list) -> box.addView(section(day)); box.addView(listCard(list.map { line(it, now) }, 68)) }
            }
        }
    }

    private fun line(n: JSONObject, now: Long) = row().apply {
        val new = unread(n)
        gravity = Gravity.TOP; background = pressable(if (new) Color.parseColor("#F3FAF7") else Color.WHITE, 0); setPadding(dp(14), dp(12), dp(14), dp(12)); setOnClickListener { open(n) }
        val (pic, fg, bg) = when (n.optString("type")) {
            "lead", "assignment" -> Triple(R.drawable.ic_person_add, Ui.ok, Ui.okBg)
            "task" -> Triple(R.drawable.ic_flag, Ui.info, Ui.infoBg)
            "payment" -> Triple(R.drawable.ic_account_balance_wallet, Ui.ok, Ui.okBg)
            "ticket" -> Triple(R.drawable.ic_confirmation_number, Ui.info, Ui.infoBg)
            "reminder" -> Triple(R.drawable.ic_schedule, Ui.warn, Ui.warnBg)
            "mention", "chat", "message" -> Triple(R.drawable.ic_chat, Ui.info, Ui.infoBg)
            "sla" -> Triple(R.drawable.ic_error_outline, Ui.bad, Ui.badBg)
            else -> Triple(R.drawable.ic_notifications, Ui.brand, Ui.soft)
        }
        addView(icon(pic, fg).apply { background = round(bg, 12); setPadding(dp(9), dp(9), dp(9), dp(9)) }, LinearLayout.LayoutParams(dp(40), dp(40)))
        val t = vertical().apply { setPadding(dp(14), 0, dp(8), 0) }
        t.addView(label(n.optString("title"), 15f, Ui.ink, new))
        n.str("body")?.let { t.addView(gap(label(it, 13f, Ui.muted).apply { maxLines = 3; ellipsize = android.text.TextUtils.TruncateAt.END }, 2)) }
        Ist.parse(n.str("createdAt"))?.let { t.addView(gap(label(Ist.near(it, now), 12f, Ui.faint), 4)) }
        addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        if (new) addView(View(this@BellActivity).apply { background = round(Ui.saffron, 5); contentDescription = "New" }, LinearLayout.LayoutParams(dp(9), dp(9)).apply { topMargin = dp(6) })
    }

    private fun open(n: JSONObject) {
        val id = n.getString("id")
        if (unread(n)) { read += id; draw(); val crm = Crm(applicationContext); kotlin.concurrent.thread { runCatching { crm.noticeRead(id) } } }
        val link = n.str("link")?.takeIf { menu?.shut(it) != true } ?: return
        val lead = SiteMenu.leadId(link)
        val path = SiteMenu.path(link, Web(this).keptMenu()?.web ?: "")
        if (lead != null) startActivity(Intent(this, LeadActivity::class.java).putExtra("id", lead))
        else if (path != null) WebActivity.open(this, path, null)
    }
}
