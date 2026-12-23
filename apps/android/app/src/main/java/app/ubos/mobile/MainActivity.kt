package app.ubos.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import app.ubos.mobile.Ui.badge
import app.ubos.mobile.Ui.caption
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.notice
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONArray
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** One of the five tabs. Its view is made once and kept, so a sync never loses the scroll position or typed text. */
abstract class Tab(protected val a: MainActivity) {
    abstract val view: View
    /** Draws what the phone knows now. */
    abstract fun draw()
    /** The person opened this tab. */
    open fun opened() = draw()
}

/**
 * The app's home, with five tabs around Home: Leads, Follow-ups, Calls and Menu (every feature of the website).
 * Syncs every 10 seconds while open; calls made from here are captured, matched to the lead and asked for an outcome.
 */
class MainActivity : Activity() {
    lateinit var store: Store
        private set
    lateinit var queue: Queue
        private set
    private class Item(val key: String, val name: String, val icon: Int, val tab: Tab) { lateinit var pill: FrameLayout; lateinit var image: ImageView; lateinit var text: TextView; lateinit var badge: TextView }
    private lateinit var items: List<Item>
    /** Opened from the menu; it has no place of its own in the bar. */
    private lateinit var settings: Item
    private lateinit var leads: LeadsTab
    /** The website's features for this person, as last read, and why they could not be read. */
    var menu: SiteMenu? = null
        private set
    var menuProblem: String? = null
        private set
    private var menuAt = 0L
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var dot: View
    private lateinit var chat: FrameLayout
    private lateinit var chatBadge: TextView
    private lateinit var bellBadge: TextView
    private lateinit var strips: LinearLayout
    private lateinit var body: FrameLayout
    private var tab = "home"
    private var drawn = ""
    private var problem: String? = null
    private var offline = false
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable { override fun run() { refresh(); handler.postDelayed(this, 10_000) } }
    private val syncing = AtomicBoolean(false)
    @Volatile private var syncAgain = false
    private var opening = false
    private var front = false
    private var backHome: Any? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this); queue = Queue(this)
        if (store.token == null || store.expired()) { signOut(); return }
        leads = LeadsTab(this)
        items = listOf(
            Item("leads", "Leads", R.drawable.ic_people, leads), Item("follow", "Follow-ups", R.drawable.ic_event_available, FollowTab(this)),
            Item("home", "Home", R.drawable.ic_home, HomeTab(this)),
            Item("calls", "Calls", R.drawable.ic_history, CallsTab(this)), Item("menu", "Menu", R.drawable.ic_grid_view, MenuTab(this)),
        )
        settings = Item("settings", "Settings", R.drawable.ic_settings, SettingsTab(this))
        menu = Web(this).keptMenu()
        val top = vertical().apply { background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Ui.brand, Ui.brandDeep)) }
        top.addView(header())
        strips = vertical().apply { setPadding(dp(16), 0, dp(16), 0) }
        top.addView(strips)
        body = FrameLayout(this)
        show(top, body, tabs(), darkTop = true, hideWhenTyping = true)
        askPermissions()
        dialFrom(intent)
        open(b?.getString("tab") ?: "home")
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putString("tab", tab) }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); dialFrom(i) }

    // ── The bar on top and the tabs at the bottom ──

    /** The UBOS logo and name on every tab, with search, team chat and notifications. */
    private fun header(): View {
        val white = Color.WHITE
        val r = row().apply { setPadding(dp(16), dp(8), dp(6), dp(8)) }
        r.addView(icon(R.drawable.ic_mark, null), LinearLayout.LayoutParams(dp(36), dp(36)))
        val t = vertical().apply { setPadding(dp(10), 0, dp(8), 0) }
        title = label("", 19f, white, true).oneLine()
        t.addView(title)
        val s = row().apply { contentDescription = "Sync now"; setOnClickListener { status.text = "Syncing…"; refresh() } }
        dot = View(this)
        s.addView(dot, LinearLayout.LayoutParams(dp(8), dp(8)).apply { rightMargin = dp(6) })
        status = label("", 13f, Ui.pale).oneLine()
        s.addView(status)
        t.addView(s)
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        fun button(res: Int, desc: String, click: () -> Unit) = iconButton(res, desc, white, click = click)
        r.addView(button(R.drawable.ic_search, "Search") { search() }, LinearLayout.LayoutParams(dp(46), dp(48)))
        // Team chat: shown while colleagues' messages are waiting; it is always in the menu.
        chat = FrameLayout(this).apply { visibility = View.GONE }
        chat.addView(button(R.drawable.ic_chat, "Team chat") { openChat() }, FrameLayout.LayoutParams(dp(46), dp(48)))
        chatBadge = badge()
        fun corner() = FrameLayout.LayoutParams(-2, dp(18), Gravity.TOP or Gravity.END).apply { topMargin = dp(4); rightMargin = dp(2) }
        chat.addView(chatBadge, corner())
        r.addView(chat)
        val bell = FrameLayout(this)
        bell.addView(button(R.drawable.ic_notifications, "Notifications") { startActivity(Intent(this, BellActivity::class.java)) }, FrameLayout.LayoutParams(dp(46), dp(48)))
        bellBadge = badge()
        bell.addView(bellBadge, corner())
        r.addView(bell)
        return r
    }

    /** The bar at the bottom, with Home as a raised button in the middle. */
    private fun tabs(): View {
        val nav = row().apply { setBackgroundColor(Color.WHITE); setPadding(dp(4), dp(6), dp(4), dp(6)); gravity = Gravity.BOTTOM; clipChildren = false; clipToPadding = false }
        for (i in items) {
            val home = i.key == "home"
            val v = vertical().apply { gravity = Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM; if (!home) background = pressable(Color.TRANSPARENT, 12); setPadding(0, dp(4), 0, dp(4)); contentDescription = i.name; setOnClickListener { open(i.key) }; clipChildren = false; clipToPadding = false }
            i.pill = FrameLayout(this)
            i.image = icon(i.icon, if (home) Color.WHITE else Ui.muted)
            i.pill.addView(i.image, FrameLayout.LayoutParams(dp(if (home) 28 else 24), dp(if (home) 28 else 24), Gravity.CENTER))
            i.badge = badge().apply { visibility = View.GONE }
            if (!home) i.pill.addView(i.badge, FrameLayout.LayoutParams(-2, dp(18), Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { leftMargin = dp(18) })
            if (home) {
                i.pill.background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Ui.brand, Ui.brandDeep)).apply { shape = GradientDrawable.OVAL; setStroke(dp(4), Color.WHITE) }
                i.pill.elevation = dp(4).toFloat()
                v.addView(i.pill, LinearLayout.LayoutParams(dp(62), dp(62)).apply { topMargin = -dp(32) })
            } else v.addView(i.pill, LinearLayout.LayoutParams(dp(56), dp(30)))
            i.text = caption(i.name, 12f, Ui.muted).apply { setPadding(0, dp(3), 0, 0) }
            v.addView(i.text)
            nav.addView(v, LinearLayout.LayoutParams(0, -2, 1f))
        }
        return nav
    }

    private fun item(key: String) = if (key == "settings") settings else items.first { it.key == key }

    fun open(key: String) {
        tab = key
        for (i in items) {
            val on = i.key == key || (key == "settings" && i.key == "menu")
            if (i.key != "home") {
                i.pill.background = if (on) round(Ui.soft, 15) else null
                i.image.imageTintList = android.content.res.ColorStateList.valueOf(if (on) Ui.brand else Ui.muted)
            }
            i.text.setTextColor(if (on) Ui.brand else Ui.muted)
            (i.pill.parent as View).isSelected = on
        }
        val t = item(key)
        body.removeAllViews()
        body.addView(t.tab.view)
        currentFocus?.clearFocus()
        getSystemService(android.view.inputmethod.InputMethodManager::class.java).hideSoftInputFromWindow(body.windowToken, 0)
        bar()
        t.tab.opened()
        drawn = key()
        holdBack(key != "home")
    }

    /** Opens the Leads tab showing one stage (from the stages on Home). */
    fun showStage(stageId: String) { leads.showStage(stageId); open("leads") }

    /** Back goes to Home first, and only from there out of the app. */
    private fun holdBack(on: Boolean) {
        if (Build.VERSION.SDK_INT < 33) return
        val now = backHome as OnBackInvokedCallback?
        if (on && now == null) { val c = OnBackInvokedCallback { back() }; onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, c); backHome = c }
        if (!on && now != null) { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(now); backHome = null }
    }

    private fun back() = open(if (tab == "settings") "menu" else "home")

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 and older")
    override fun onBackPressed() { if (tab != "home") back() else @Suppress("DEPRECATION") super.onBackPressed() }

    /** Title, sync status, chat, badges and the strips for a missing connection or permission. */
    private fun bar() {
        title.text = if (tab == "home") "UBOS" else item(tab).name
        val waiting = queue.waitingCount()
        status.text = when {
            offline -> "Offline" + (if (waiting > 0) " · $waiting ${calls(waiting)} saved" else "")
            problem != null -> problem
            waiting > 0 -> "$waiting ${calls(waiting)} waiting to sync"
            store.lastSync > 0 -> "Synced " + Ist.time(store.lastSync)
            else -> "Syncing…"
        }
        dot.background = round(if (offline || problem != null) Color.parseColor("#FF8A7A") else if (waiting > 0 || store.lastSync == 0L) Ui.saffron else Color.parseColor("#5FE0A6"), 4)
        val unread = chatUnread()
        chat.visibility = if (unread > 0) View.VISIBLE else View.GONE
        chatBadge.text = if (unread > 99) "99+" else "$unread"
        val news = store.loadSync()?.optJSONArray("notices")?.length() ?: 0
        bellBadge.visibility = if (news > 0) View.VISIBLE else View.GONE
        bellBadge.text = if (news > 99) "99+" else "$news"
        val due = dueNow()
        items.first { it.key == "follow" }.badge.apply { visibility = if (due > 0) View.VISIBLE else View.GONE; text = if (due > 99) "99+" else "$due" }
        strips.removeAllViews()
        fun strip(v: View) = strips.addView(v, Ui.lp().apply { bottomMargin = dp(10) })
        if (offline) strip(notice(R.drawable.ic_cloud_off, if (store.lastSync > 0) "No connection. Last update: ${Ist.near(store.lastSync, System.currentTimeMillis())}." else "No connection. Connect to the internet to load your leads.", "Retry") { status.text = "Syncing…"; refresh() })
        if (!allowed(Manifest.permission.CALL_PHONE) || !allowed(Manifest.permission.READ_CALL_LOG)) strip(notice(R.drawable.ic_lock, "Allow calling and call log to call leads and sync your calls.", "Allow") { allowCalling() })
    }

    private fun calls(n: Int) = if (n == 1) "call" else "calls"
    private fun dueNow(): Int { val now = System.currentTimeMillis(); return meta().followUps.count { (Ist.parse(it.str("dueAt")) ?: Long.MAX_VALUE) < now } }

    // ── Permissions ──

    private val needed: Array<String> get() = buildList {
        add(Manifest.permission.CALL_PHONE); add(Manifest.permission.READ_CALL_LOG); add(Manifest.permission.READ_PHONE_STATE)
        if (Build.VERSION.SDK_INT >= 33) { add(Manifest.permission.POST_NOTIFICATIONS); add(Manifest.permission.READ_MEDIA_AUDIO) } else add(Manifest.permission.READ_EXTERNAL_STORAGE)
    }.toTypedArray()
    private fun allowed(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    fun allAllowed() = needed.all(::allowed)
    private var askedAt = 0L
    private fun askPermissions() { val m = needed.filter { !allowed(it) }; if (m.isNotEmpty()) { askedAt = System.currentTimeMillis(); requestPermissions(m.toTypedArray(), 1) } }

    /** Asks for the permissions. After two refusals Android no longer shows the question, so the app's settings open instead. */
    fun allowCalling() { fromTap = true; askPermissions() }
    private var fromTap = false

    override fun onRequestPermissionsResult(c: Int, p: Array<out String>, g: IntArray) {
        // An answer within half a second was not given by a person: Android refused without asking.
        if (fromTap && !allAllowed() && System.currentTimeMillis() - askedAt < 500) {
            toast("Open Permissions and allow Phone, Call logs, Music and audio, and Notifications.")
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        }
        fromTap = false
        bar(); refresh()
    }

    // ── Sync ──

    override fun onResume() {
        super.onResume(); front = true; shown = this; opening = false
        if (store.token == null || store.expired()) { signOut(); return }
        bar(); item(tab).tab.opened(); drawn = key(); handler.post(tick); loadMenu()
    }
    override fun onPause() { super.onPause(); front = false; shown = null; handler.removeCallbacks(tick) }

    /** What the screen shows depends on the last sync, the waiting calls and the minute (follow-ups become late). */
    private fun key() = "$tab ${offline && store.loadSync() == null} ${Store.stamp} ${queue.waitingCount()} ${System.currentTimeMillis() / 60_000}"

    /** One pass at a time: a slow upload must not be started again by the next tick. */
    fun refresh() {
        if (!syncing.compareAndSet(false, true)) { syncAgain = true; return }
        thread {
            var said: String? = null
            var lost = false
            var dial: JSONArray? = null
            try { dial = Sync(this).all { runOnUiThread { if (front) { problem = null; offline = false; bar(); drawIfNew() } } } }
            catch (e: ApiError) { said = e.message; if (e.code == "DEVICE_REVOKED") { syncing.set(false); runOnUiThread { if (!isFinishing) signOut() }; return@thread } }
            catch (_: java.io.IOException) { lost = true }
            catch (_: Exception) { said = "Sync did not finish. Trying again." }
            syncing.set(false)
            runOnUiThread {
                if (!front) return@runOnUiThread // a pass that finished after another screen opened
                problem = said; offline = lost
                bar()
                drawIfNew()
                val next = queue.nextOutcome()
                if (next != null && !opening) { opening = true; startActivity(Intent(this, OutcomeActivity::class.java).putExtra("id", next.externalId)) }
                else if (dial != null && dial.length() > 0) { val d = dial.getJSONObject(0); placeCall(d.getString("number"), d.optString("leadId")) }
                if (syncAgain) { syncAgain = false; refresh() }
            }
        }
    }

    /** Before the first sync has brought anything: grey blocks while it runs, or what to do when there is no internet. */
    fun nothingYet(): View = if (offline) empty(R.drawable.ic_cloud_off, "Your leads are not here yet", "They load by themselves as soon as you are online.") else loading(5)

    /** Draws the open tab again, after something was changed on this phone. */
    fun redraw() { item(tab).tab.draw() }

    private fun drawIfNew() { if (key() != drawn) { redraw(); drawn = key() } }

    fun meta() = Meta(store.loadSync())

    // ── Actions the tabs share ──

    /** Ends this phone's sign-in on the server too (best effort), then shows the login screen. */
    fun signOut() {
        Sync(applicationContext).signOut()
        startActivity(Intent(this, LoginActivity::class.java)); finish()
    }

    companion object {
        @Volatile private var shown: MainActivity? = null
        /** A push arrived: if this screen, or a page of the website, is open it syncs at once. */
        fun wake(): Boolean { val a = shown ?: return WebActivity.wake(); a.runOnUiThread { a.refresh() }; return true }
    }

    fun chatUnread() = store.loadSync()?.optJSONObject("chat")?.optInt("unread", 0) ?: 0
    fun openChat() = WebActivity.open(this, "/app/chat", "Team chat")
    fun search() = startActivity(Intent(this, SearchActivity::class.java))

    /** Reads which features this person has: at most every 10 minutes, or at once when asked for. */
    fun loadMenu(now: Boolean = false) {
        if (!now && System.currentTimeMillis() - menuAt < 600_000) return
        menuAt = System.currentTimeMillis()
        val line = store.workspaceId
        work({ Web(this).menu() }, { menuAt = 0; menuProblem = it; if (tab == "menu") redraw() }) {
            if (line != store.workspaceId) return@work // another business line was chosen meanwhile
            val news = menuProblem != null || menu?.pages != it.pages || menu?.workspaceId != it.workspaceId || menu?.workspaces?.size != it.workspaces.size
            menuProblem = null; menu = it
            if (news && (tab == "menu" || tab == "home")) redraw()
        }
    }

    fun openLead(id: String) = startActivity(Intent(this, LeadActivity::class.java).putExtra("id", id))
    fun addLead() {
        if (store.loadSync() == null) { toast("Your leads are still loading. Try again in a moment."); return }
        if (meta().me.optJSONArray("canCreateIn").strings().isEmpty()) { toast("You cannot add leads. Ask your admin."); return }
        startActivity(Intent(this, AddLeadActivity::class.java))
    }
    fun startDialer(ids: List<String>) = startActivity(Intent(this, DialerActivity::class.java).putStringArrayListExtra("ids", ArrayList(ids)))
    /** Goes on with a list that was left before its end. */
    fun continueDialer() = startActivity(Intent(this, DialerActivity::class.java))

    /** Only our own notification may start a call: other apps can open this screen too, but do not know the key. */
    private fun dialFrom(i: Intent) { if (i.getStringExtra("key") == store.installId) i.getStringExtra("dial")?.let { placeCall(it, "") } }

    fun placeCall(number: String, leadId: String) {
        if (!allowed(Manifest.permission.CALL_PHONE)) { allowCalling(); return }
        Calls.place(this, number, leadId)
    }
}
