package app.ubos.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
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
import app.ubos.mobile.Ui.avatar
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
 * The app's home, with five tabs like a telecalling CRM: Home (my numbers), Leads, Follow-ups, Calls and More.
 * Syncs every 10 seconds while open; calls made from here are captured, matched to the lead and asked for an outcome.
 */
class MainActivity : Activity() {
    lateinit var store: Store
        private set
    lateinit var queue: Queue
        private set
    private class Item(val key: String, val name: String, val icon: Int, val tab: Tab) { lateinit var pill: FrameLayout; lateinit var image: ImageView; lateinit var text: TextView; lateinit var badge: TextView }
    private lateinit var items: List<Item>
    private lateinit var leads: LeadsTab
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var dot: View
    private lateinit var chat: FrameLayout
    private lateinit var chatBadge: TextView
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
            Item("home", "Home", R.drawable.ic_home, HomeTab(this)), Item("leads", "Leads", R.drawable.ic_people, leads),
            Item("follow", "Follow-ups", R.drawable.ic_event_available, FollowTab(this)), Item("calls", "Calls", R.drawable.ic_history, CallsTab(this)),
            Item("more", "More", R.drawable.ic_more_horiz, MoreTab(this)),
        )
        val top = vertical().apply { setBackgroundColor(android.graphics.Color.WHITE) }
        top.addView(header())
        strips = vertical().apply { setPadding(dp(16), 0, dp(16), 0) }
        top.addView(strips)
        body = FrameLayout(this)
        show(top, body, tabs(), hideWhenTyping = true)
        askPermissions()
        dialFrom(intent)
        open(b?.getString("tab") ?: "home")
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putString("tab", tab) }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); dialFrom(i) }

    // ── The bar on top and the tabs at the bottom ──

    private fun header(): View {
        val r = row().apply { setPadding(dp(16), dp(8), dp(8), dp(8)) }
        r.addView(avatar(store.userName, 40).apply { setOnClickListener { open("more") } })
        val t = vertical().apply { setPadding(dp(12), 0, dp(8), 0) }
        title = label("", 18f, Ui.ink, true).oneLine()
        t.addView(title)
        val s = row().apply { contentDescription = "Sync now"; setOnClickListener { status.text = "Syncing…"; refresh() } }
        dot = View(this)
        s.addView(dot, LinearLayout.LayoutParams(dp(8), dp(8)).apply { rightMargin = dp(6) })
        status = label("", 13f, Ui.muted).oneLine()
        s.addView(status)
        t.addView(s)
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        // Team chat: unread messages from colleagues; a tap opens the chat in the browser.
        chat = FrameLayout(this).apply { visibility = View.GONE }
        chat.addView(iconButton(R.drawable.ic_chat, "Team chat") { openChat() }, FrameLayout.LayoutParams(dp(48), dp(48)))
        chatBadge = badge()
        chat.addView(chatBadge, FrameLayout.LayoutParams(-2, dp(18), Gravity.TOP or Gravity.END).apply { topMargin = dp(5); rightMargin = dp(3) })
        r.addView(chat)
        r.addView(iconButton(R.drawable.ic_person_add, "Add a lead", Ui.brand, Ui.soft) { addLead() }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { leftMargin = dp(4); rightMargin = dp(4) })
        return r
    }

    private fun badge() = label("", 11f, android.graphics.Color.WHITE, true).apply { gravity = Gravity.CENTER; minWidth = dp(18); background = round(Ui.bad, 9); setPadding(dp(5), 0, dp(5), 0) }

    private fun tabs(): View {
        val nav = row().apply { setBackgroundColor(android.graphics.Color.WHITE); setPadding(dp(4), dp(6), dp(4), dp(6)) }
        for (i in items) {
            val v = vertical().apply { gravity = Gravity.CENTER_HORIZONTAL; background = pressable(android.graphics.Color.TRANSPARENT, 12); setPadding(0, dp(4), 0, dp(4)); contentDescription = i.name; setOnClickListener { open(i.key) } }
            i.pill = FrameLayout(this)
            i.image = icon(i.icon, Ui.muted)
            i.pill.addView(i.image, FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER))
            i.badge = badge().apply { visibility = View.GONE }
            i.pill.addView(i.badge, FrameLayout.LayoutParams(-2, dp(18), Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { leftMargin = dp(18) })
            v.addView(i.pill, LinearLayout.LayoutParams(dp(56), dp(30)))
            i.text = caption(i.name, 12f, Ui.muted).apply { setPadding(0, dp(3), 0, 0) }
            v.addView(i.text)
            nav.addView(v, LinearLayout.LayoutParams(0, -2, 1f))
        }
        return nav
    }

    fun open(key: String) {
        tab = key
        for (i in items) {
            val on = i.key == key
            i.pill.background = if (on) round(Ui.soft, 15) else null
            i.image.imageTintList = android.content.res.ColorStateList.valueOf(if (on) Ui.brand else Ui.muted)
            i.text.setTextColor(if (on) Ui.brand else Ui.muted)
            (i.pill.parent as View).isSelected = on
        }
        val t = items.first { it.key == key }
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
        if (on && now == null) { val c = OnBackInvokedCallback { open("home") }; onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, c); backHome = c }
        if (!on && now != null) { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(now); backHome = null }
    }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 and older")
    override fun onBackPressed() { if (tab != "home") open("home") else @Suppress("DEPRECATION") super.onBackPressed() }

    /** Title, sync status, chat, badges and the strips for a missing connection or permission. */
    private fun bar() {
        val first = store.userName.substringBefore(' ')
        val hour = java.util.Calendar.getInstance(Ist.zone).get(java.util.Calendar.HOUR_OF_DAY)
        title.text = if (tab == "home") (if (hour < 12) "Good morning" else if (hour < 17) "Good afternoon" else "Good evening") + (if (first.isEmpty()) "" else ", $first") else items.first { it.key == tab }.name
        val waiting = queue.waitingCount()
        status.text = when {
            offline -> "Offline" + (if (waiting > 0) " · $waiting ${calls(waiting)} saved" else "")
            problem != null -> problem
            waiting > 0 -> "$waiting ${calls(waiting)} waiting to sync"
            store.lastSync > 0 -> "Synced " + Ist.time(store.lastSync)
            else -> "Syncing…"
        }
        dot.background = round(if (offline || problem != null) Ui.bad else if (waiting > 0 || store.lastSync == 0L) Ui.saffron else Ui.ok, 4)
        val c = store.loadSync()?.optJSONObject("chat")
        val unread = c?.optInt("unread", 0) ?: 0
        chat.visibility = if (unread > 0) View.VISIBLE else View.GONE
        chatBadge.text = if (unread > 99) "99+" else "$unread"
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
        bar(); items.first { it.key == tab }.tab.opened(); drawn = key(); handler.post(tick)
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
    fun redraw() { items.first { it.key == tab }.tab.draw() }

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
        /** A push arrived: if this screen is open it syncs at once. */
        fun wake(): Boolean { val a = shown ?: return false; a.runOnUiThread { a.refresh() }; return true }
    }

    fun chatUrl() = store.loadSync()?.optJSONObject("chat")?.optString("url", "")?.takeIf { it.startsWith("http") }
    fun openChat() { chatUrl()?.let { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it))) } } }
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
        store.dialNumber = Phones.key(number); store.dialLead = leadId
        try { startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number"))) } catch (_: Exception) { toast("This phone cannot make calls.") }
    }
}
