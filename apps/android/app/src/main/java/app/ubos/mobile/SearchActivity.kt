package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** One search over everything: features, leads and customers, like the search on the website. */
class SearchActivity : Activity() {
    private lateinit var box: LinearLayout
    private lateinit var search: Field
    private var menu: SiteMenu? = null
    private var sells = true
    private var leads: List<JSONObject>? = null
    private var customers: List<JSONObject>? = null
    private var failed: String? = null
    private var asked = 0
    private var soon: Runnable? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        if (Store(this).token == null) { finish(); return }
        menu = Web(this).keptMenu()
        sells = Meta(Store(this).loadSync()).sells != false
        search = Field(this, "", hint = if (sells) "Leads, customers or features" else if (menu?.canCustomers == true) "Customers or features" else "Search features")
        val top = row().apply { setBackgroundColor(Color.WHITE); setPadding(dp(4), dp(8), dp(16), dp(8)) }
        top.addView(iconButton(R.drawable.ic_arrow_back, "Back") { finish() }, LinearLayout.LayoutParams(dp(48), dp(48)))
        top.addView(search, LinearLayout.LayoutParams(0, -2, 1f))
        box = vertical().apply { setPadding(dp(16), dp(4), dp(16), dp(24)) }
        show(top, scroll(box))
        search.edit.changed { soon?.let(box::removeCallbacks); leads = null; customers = null; failed = null; asked++; draw(); if (it.trim().length >= 2) { soon = Runnable { ask(it.trim()) }.also { r -> box.postDelayed(r, 300) } } }
        search.edit.requestFocus()
        draw()
    }

    private fun ask(q: String) {
        val mine = asked
        // Leads this phone knows are there before UBOS answers.
        val m = Meta(Store(this).loadSync())
        if (!sells) leads = emptyList()
        else {
            leads = m.leads.filter { it.optString("name").contains(q, true) || (q.count(Char::isDigit) >= 3 && it.optString("phoneDisplay").filter(Char::isDigit).contains(q.filter(Char::isDigit))) }.take(SHOWN).ifEmpty { null }
        }
        draw()
        if (sells) work({ Crm(this).search(q, null, true) }, { if (mine == asked) { failed = it; leads = leads ?: emptyList(); draw() } }) { if (mine == asked) { leads = it.take(SHOWN); draw() } }
        if (menu?.canCustomers == true) work({ Web(this).list("/api/v1/customers?q=" + java.net.URLEncoder.encode(q, "UTF-8")).objects() }, { if (mine == asked) { customers = emptyList(); draw() } }) { if (mine == asked) { customers = it.take(SHOWN); draw() } }
        else { customers = emptyList(); draw() }
    }

    private fun draw() {
        val q = search.value
        box.removeAllViews()
        val pages = menu?.pages.orEmpty().filter { q.isEmpty() || it.label.contains(q, true) || it.section?.contains(q, true) == true || menu?.moduleOf(it)?.contains(q, true) == true }.sortedByDescending { it.label.contains(q, true) }.take(if (q.isEmpty()) 8 else SHOWN)
        val l = leads.orEmpty(); val c = customers.orEmpty()
        group("Leads", l.map { x -> line(avatar(x.optString("name"), 40), x.optString("name"), listOfNotNull(x.str("phoneDisplay"), x.str("stage")).joinToString(" · ")) { startActivity(Intent(this, LeadActivity::class.java).putExtra("id", x.getString("id"))) } })
        group("Customers", c.map { x -> line(avatar(x.optString("name"), 40), x.optString("name"), listOfNotNull(x.str("code"), x.str("mobile")).joinToString(" · ")) { WebActivity.open(this, "/app/customers/${x.getString("id")}", x.optString("name")) } })
        group(if (q.isEmpty()) "Features" else "Features found", pages.map { p -> line(icon(Look.icon(p), Look.colour(p.group)), p.label, menu?.moduleOf(p).orEmpty()) { WebActivity.open(this, p.href, p.label) } })
        val searching = q.length >= 2 && (leads == null || customers == null)
        if (searching) box.addView(gapped(label("Searching…", 14f, Ui.muted), 20))
        else if (failed != null && l.isEmpty()) box.addView(empty(R.drawable.ic_cloud_off, "Search did not work", failed!!, "Try again") { failed = null; leads = null; customers = null; ask(q) })
        else if (q.length >= 2 && l.isEmpty() && c.isEmpty() && pages.isEmpty()) box.addView(empty(R.drawable.ic_search_off, "Nothing found", if (sells) "Check the spelling, or search by mobile number." else "Check the spelling."))
    }

    private fun group(title: String, lines: List<View>) {
        if (lines.isEmpty()) return
        box.addView(section(title))
        box.addView(listCard(lines, 68))
    }

    private fun line(picture: View, name: String, sub: String, click: () -> Unit) = row().apply {
        background = pressable(Color.WHITE, 0); minimumHeight = dp(56); setPadding(dp(14), dp(8), dp(12), dp(8)); setOnClickListener { click() }
        val hold = android.widget.FrameLayout(this@SearchActivity)
        val s = if (picture is android.widget.ImageView) dp(24) else dp(40)
        hold.addView(picture, android.widget.FrameLayout.LayoutParams(s, s, android.view.Gravity.CENTER))
        addView(hold, LinearLayout.LayoutParams(dp(40), dp(40)))
        val t = vertical().apply { setPadding(dp(14), 0, dp(8), 0) }
        t.addView(label(name, 15f, Ui.ink, true).oneLine())
        if (sub.isNotEmpty()) t.addView(label(sub, 13f, Ui.muted).oneLine())
        addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        addView(icon(R.drawable.ic_chevron_right, Ui.faint), LinearLayout.LayoutParams(dp(20), dp(20)))
    }

    private companion object { const val SHOWN = 6 }
}
