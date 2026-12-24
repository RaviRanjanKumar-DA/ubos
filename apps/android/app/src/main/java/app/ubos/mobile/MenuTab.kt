package app.ubos.mobile

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.notice
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.vertical

/** The picture and colour of each feature. A feature this app does not know yet still gets a fitting picture. */
object Look {
    private val byPage = mapOf(
        "/app/dashboard" to R.drawable.ic_dashboard, "/app/reports" to R.drawable.ic_bar_chart, "/app/journeys" to R.drawable.ic_timeline, "/app/inbox" to R.drawable.ic_inbox, "/app/tickets" to R.drawable.ic_confirmation_number,
        "/app/inventory" to R.drawable.ic_inventory_2, "/app/me/attendance" to R.drawable.ic_fingerprint, "/app/customers" to R.drawable.ic_people, "/app/my-payslips" to R.drawable.ic_account_balance_wallet, "/app/marketplace" to R.drawable.ic_workspaces,
        "/app/business-setup" to R.drawable.ic_rocket_launch, "/app/brand-kit" to R.drawable.ic_palette, "/app/website" to R.drawable.ic_language, "/app/support-calls" to R.drawable.ic_support_agent, "/app/surveys" to R.drawable.ic_reviews,
        "/app/checkout" to R.drawable.ic_shopping_cart, "/app/memberships" to R.drawable.ic_card_membership, "/app/loyalty" to R.drawable.ic_loyalty, "/app/courses" to R.drawable.ic_school, "/app/batches" to R.drawable.ic_groups,
        "/app/tests" to R.drawable.ic_quiz, "/app/certificates" to R.drawable.ic_workspace_premium, "/app/partners" to R.drawable.ic_handshake, "/app/ai-agents" to R.drawable.ic_smart_toy, "/app/ai" to R.drawable.ic_auto_awesome,
    )
    private val byName = mapOf(
        "dashboard" to R.drawable.ic_dashboard, "trend" to R.drawable.ic_trending_up, "flag" to R.drawable.ic_flag, "forum" to R.drawable.ic_forum, "calendar" to R.drawable.ic_calendar_month, "funnel" to R.drawable.ic_filter_alt, "list" to R.drawable.ic_list,
        "board" to R.drawable.ic_grid_view, "hr" to R.drawable.ic_badge, "upload" to R.drawable.ic_upload, "form" to R.drawable.ic_assignment, "tag" to R.drawable.ic_sell, "share" to R.drawable.ic_share, "clock" to R.drawable.ic_schedule, "tree" to R.drawable.ic_account_tree,
        "check" to R.drawable.ic_check_circle, "unlock" to R.drawable.ic_lock_open, "receipt" to R.drawable.ic_receipt_long, "star" to R.drawable.ic_star, "calls" to R.drawable.ic_call, "phone" to R.drawable.ic_phone, "checklist" to R.drawable.ic_checklist, "mail" to R.drawable.ic_mail,
        "ai" to R.drawable.ic_auto_awesome, "megaphone" to R.drawable.ic_campaign, "finance" to R.drawable.ic_account_balance_wallet, "chat" to R.drawable.ic_chat, "refresh" to R.drawable.ic_sync, "integrations" to R.drawable.ic_link, "code" to R.drawable.ic_code,
        "workspaces" to R.drawable.ic_workspaces, "leads" to R.drawable.ic_people, "audit" to R.drawable.ic_verified_user, "tenants" to R.drawable.ic_apartment, "lock" to R.drawable.ic_lock, "history" to R.drawable.ic_history, "pin" to R.drawable.ic_location_on, "play" to R.drawable.ic_play_circle, "bolt" to R.drawable.ic_bolt,
    )
    private val colours = mapOf("work" to "#0F5C4C", "sales" to "#24589E", "comm" to "#14753F", "marketing" to "#A32E5B", "support" to "#1B6575", "finance" to "#B45309", "people" to "#6A3FA0", "projects" to "#3A55B4", "field" to "#A6401B", "automations" to "#4C5A6B", "ai" to "#7A3E9D", "org" to "#4C5A55", "custom" to "#1B6575", "orders" to "#A6401B", "reports" to "#24589E", "business" to "#8A5200", "events" to "#0B6E99", "partners" to "#14753F", "online" to "#A32E5B", "feedback" to "#1B6575").mapValues { Color.parseColor(it.value) }

    private val byModule = mapOf("work" to R.drawable.ic_dashboard, "business" to R.drawable.ic_rocket_launch, "support" to R.drawable.ic_support_agent, "events" to R.drawable.ic_school, "partners" to R.drawable.ic_handshake, "org" to R.drawable.ic_settings)

    fun icon(m: Module) = byModule[m.id] ?: byName[m.icon] ?: R.drawable.ic_grid_view
    fun icon(p: Page) = byPage[p.href] ?: byName[p.icon] ?: R.drawable.ic_grid_view
    fun colour(group: String) = colours[group] ?: Ui.brand
    /** The same colour, very light, for the tile behind the picture. */
    fun pale(c: Int) = Color.rgb(255 - (255 - Color.red(c)) / 9, 255 - (255 - Color.green(c)) / 9, 255 - (255 - Color.blue(c)) / 9)

    /** One feature as a coloured tile with its name below. */
    fun tile(a: MainActivity, name: String, picture: Int, colour: Int, badge: Int = 0, hold: (() -> Unit)? = null, click: () -> Unit): View = with(Ui) {
        a.vertical().apply {
            gravity = Gravity.CENTER_HORIZONTAL; background = a.pressable(Color.TRANSPARENT, 14); setPadding(a.dp(2), a.dp(10), a.dp(2), a.dp(8)); contentDescription = name
            setOnClickListener { click() }; springy(); clipChildren = false; clipToPadding = false
            if (hold != null) setOnLongClickListener { hold(); true }
            val f = FrameLayout(a).apply { clipChildren = false }
            // White on a strong colour, with a little light from the top left, so every department is known by its colour.
            f.addView(a.icon(picture, Color.WHITE).apply { background = a.blend(lighter(colour, 0.28f), colour, 17); lift(3); setPadding(a.dp(13), a.dp(13), a.dp(13), a.dp(13)) }, FrameLayout.LayoutParams(a.dp(50), a.dp(50), Gravity.CENTER))
            if (badge > 0) f.addView(a.badge().apply { text = if (badge > 99) "99+" else "$badge"; elevation = a.dp(4).toFloat(); outlineProvider = null }, FrameLayout.LayoutParams(-2, a.dp(18), Gravity.TOP or Gravity.END))
            addView(f, LinearLayout.LayoutParams(a.dp(60), a.dp(54)))
            addView(a.label(name, 12f, ink).apply { gravity = Gravity.CENTER; maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END; setPadding(0, a.dp(6), 0, 0) })
        }
    }

    /** Tiles in rows of four, or three on a narrow phone or with large text. */
    fun grid(a: MainActivity, tiles: List<View>): View = with(Ui) {
        val c = a.resources.configuration
        val across = if (c.screenWidthDp < 350 || c.fontScale > 1.2f) 3 else if (c.screenWidthDp >= 600) 6 else 4
        a.card(6).apply {
            tiles.chunked(across).forEach { line ->
                addView(a.row().apply { gravity = Gravity.TOP; line.forEach { addView(it, LinearLayout.LayoutParams(0, -2, 1f)) }; repeat(across - line.size) { addView(View(a), LinearLayout.LayoutParams(0, 1, 1f)) } })
            }
        }
    }
}

/** Everything UBOS offers this person: the website's menu in modules and sections, with search and the business line switch. */
class MenuTab(a: MainActivity) : Tab(a) {
    private val box = a.vertical().apply { setPadding(a.dp(16), a.dp(16), a.dp(16), a.dp(24)) }
    override val view: View = a.scroll(box)

    override fun opened() { draw(); a.loadMenu(true) }

    override fun draw() {
        val s = a.store
        val m = a.menu
        box.removeAllViews()
        // Who is signed in, and the way to the settings.
        box.addView(a.card(16) { a.open("settings") }.apply {
            contentDescription = "Settings and log out"
            background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), Waves(a, 18, 18), a.round(Color.WHITE, 18))
            val r = a.row()
            r.addView(a.avatar(s.userName, 48))
            val t = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(8), 0) }
            t.addView(a.label(s.userName, 18f, Color.WHITE, true).oneLine())
            t.addView(a.label(s.organization, 13f, Ui.pale).oneLine())
            // What the admin made this person, so it is clear why these features are here.
            m?.role?.let { role -> t.addView(a.row().apply { setPadding(0, a.dp(8), 0, 0); addView(a.icon(R.drawable.ic_verified_user, Ui.saffron), LinearLayout.LayoutParams(a.dp(15), a.dp(15)).apply { rightMargin = a.dp(5) }); addView(a.label(role, 13f, Color.WHITE, true).oneLine()) }) }
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            r.addView(a.icon(R.drawable.ic_settings, Color.WHITE), LinearLayout.LayoutParams(a.dp(24), a.dp(24)))
            addView(r)
        })
        box.addView(a.gap(a.row().apply {
            background = a.pressable(Color.WHITE, 14, Ui.line); minimumHeight = a.dp(50); setPadding(a.dp(14), 0, a.dp(14), 0); contentDescription = "Search everything"; setOnClickListener { a.search() }
            addView(a.icon(R.drawable.ic_search, Ui.muted), LinearLayout.LayoutParams(a.dp(22), a.dp(22)))
            addView(a.label(if (a.meta().sells == true) "Search leads, customers or features" else "Search features", 15f, Ui.muted).oneLine().apply { setPadding(a.dp(12), 0, 0, 0) })
        }, 12))
        if (m == null) {
            val why = a.menuProblem
            box.addView(a.gap(if (why == null) a.loading(5) else a.empty(R.drawable.ic_cloud_off, "The features could not be loaded", why, "Try again") { a.loadMenu(true); draw() }, 16))
            return
        }
        if (m.workspaces.size > 1) box.addView(a.gap(a.card(14) { chooseLine(m) }.apply {
            val r = a.row()
            r.addView(a.icon(R.drawable.ic_swap_horiz, Ui.brand), LinearLayout.LayoutParams(a.dp(22), a.dp(22)))
            val t = a.vertical().apply { setPadding(a.dp(12), 0, a.dp(8), 0) }
            t.addView(a.label("Business line", 12f, Ui.muted)); t.addView(a.label(m.workspaceName, 15f, Ui.ink, true).oneLine())
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            r.addView(a.label("Change", 14f, Ui.brand, true))
            addView(r)
        }, 12))
        a.menuProblem?.let { box.addView(a.gap(a.notice(R.drawable.ic_cloud_off, "The menu may be out of date. $it", "Retry") { a.loadMenu(true) }, 12)) }
        val modules = if (all) m.modules else m.shorter
        val overview = modules.filter { it.id == "work" }
        overview.forEach { box.addView(a.section(it.title)); box.addView(tiles(it.pages, m)) }
        val rest = modules - overview.toSet()
        // A short menu is shown as it is; in a long one, one module is open at a time, as on the website.
        if (rest.sumOf { it.pages.size } <= FEW) rest.forEach { x -> box.addView(a.section(x.title)); box.addView(tiles(x.pages, m)) }
        else {
            box.addView(a.section("Modules", rest.size))
            rest.forEach { x -> box.addView(module(x, m), Ui.lp().apply { bottomMargin = a.dp(10) }) }
        }
        if (m.away > 0) box.addView(a.gap(a.quiet(if (all) "Show fewer pages" else "Show all pages (${m.away} more)", R.drawable.ic_list) { all = !all; draw() }, 6))
        box.addView(a.gap(a.label("Tip: press and hold a feature to put it on Home, or to take it off.", 13f, Ui.muted), 16))
    }

    /** The module whose pages are shown, and whether the pages this business line put away are shown too. */
    private var open: String? = null
    private var all = false

    private fun tiles(pages: List<Page>, m: SiteMenu) = Look.grid(a, pages.map { p -> Look.tile(a, p.label, Look.icon(p), Look.colour(p.group), if (p.href == "/app/chat") a.chatUnread() else 0, hold = { pin(p, m) }) { WebActivity.open(a, p.href, p.label) } })

    /** The pages of a module, section by section. */
    private fun inside(x: Module, m: SiteMenu): List<View> = x.sections.flatMap { (name, pages) ->
        listOfNotNull(name?.let { a.label(it, 13f, Ui.muted, true).apply { setPadding(a.dp(4), a.dp(12), 0, a.dp(8)) } }, tiles(pages, m))
    }

    /** One module as a line that opens and closes. A module with one page is that page. */
    private fun module(x: Module, m: SiteMenu): View {
        val only = x.pages.singleOrNull()
        val on = only == null && open == x.id
        val c = a.vertical()
        val head = a.row().apply {
            background = a.pressable(Color.WHITE, 16, if (on) Look.colour(x.id) else Ui.hair); minimumHeight = a.dp(64); setPadding(a.dp(12), a.dp(8), a.dp(14), a.dp(8))
            contentDescription = x.title + if (only != null) "" else if (on) ", open" else ", closed"
            with(Ui) { lift(1) }
            addView(a.icon(Look.icon(x), Look.colour(x.id)).apply { background = a.round(Look.pale(Look.colour(x.id)), 13); setPadding(a.dp(10), a.dp(10), a.dp(10), a.dp(10)) }, LinearLayout.LayoutParams(a.dp(44), a.dp(44)))
            val t = a.vertical().apply { setPadding(a.dp(14), 0, a.dp(8), 0) }
            t.addView(a.label(x.title, 16f, Ui.ink, true).oneLine())
            // What is inside, so nobody has to open every module to find a page.
            if (only == null) t.addView(a.label(x.pages.joinToString(", ") { it.label }, 13f, Ui.muted).oneLine())
            addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            addView(a.icon(if (only != null) R.drawable.ic_chevron_right else R.drawable.ic_expand_more, Ui.muted).apply { if (on) rotation = 180f }, LinearLayout.LayoutParams(a.dp(24), a.dp(24)))
            setOnClickListener {
                if (only != null) { WebActivity.open(a, only.href, only.label); return@setOnClickListener }
                open = if (on) null else x.id
                draw()
                // The module above closed and everything moved up: the opened one stays in view.
                if (!on) view.post { opened?.let { v -> (view as ScrollView).smoothScrollTo(0, (v.top - a.dp(12)).coerceAtLeast(0)) } }
            }
            if (only != null) setOnLongClickListener { pin(only, m); true }
        }
        c.addView(head)
        if (on) { opened = c; inside(x, m).forEachIndexed { i, v -> c.addView(if (i == 0 && x.sections.size == 1) a.gap(v, 8) else v) } }
        return c
    }
    private var opened: View? = null

    private fun chooseLine(m: SiteMenu) {
        val ids = (if (m.organizationView) listOf<String?>(null) else emptyList()) + m.workspaces.map { it.getString("id") }
        val names = (if (m.organizationView) listOf("All business lines") else emptyList()) + m.workspaces.map { it.optString("name") }
        a.pick("Business line", names, ids.indexOf(m.workspaceId)) { i -> a.store.workspaceId = ids[i]; a.toast(names[i]); a.loadMenu(true) }
    }

    private fun pin(p: Page, m: SiteMenu) {
        val now = m.home(a.store.pins, HOME).map { it.href }
        if (p.href in now) { a.store.pins = now - p.href; a.toast("${p.label} is no longer on Home."); return }
        a.store.pins = (listOf(p.href) + now).take(HOME)
        a.toast("${p.label} is on Home now.")
    }

    companion object { const val HOME = 6; private const val FEW = 16 }
}
