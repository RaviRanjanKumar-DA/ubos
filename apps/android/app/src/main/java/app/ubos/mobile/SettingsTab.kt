package app.ubos.mobile

import android.content.Intent
import android.graphics.Color
import android.provider.Settings
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ask.confirm
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.vertical

/** Settings of this phone and log out; opened from the menu. */
class SettingsTab(a: MainActivity) : Tab(a) {
    private val box = a.vertical().apply { setPadding(a.dp(16), a.dp(16), a.dp(16), a.dp(24)) }
    override val view: View = a.scroll(box)

    override fun draw() {
        val s = a.store
        val m = a.meta()
        val sells = m.sells != false
        box.removeAllViews()
        val me = a.card()
        val r = a.row()
        r.addView(a.avatar(s.userName, 56))
        val t = a.vertical().apply { setPadding(a.dp(14), 0, 0, 0) }
        t.addView(a.label(s.userName, 18f, Ui.ink, true).oneLine())
        t.addView(a.label(listOfNotNull(a.menu?.role, s.organization).joinToString(" · "), 14f, Ui.muted).oneLine())
        t.addView(a.label(s.server.removePrefix("https://").removePrefix("http://"), 13f, Ui.faint).oneLine())
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        me.addView(r)
        box.addView(me)

        val lines = ArrayList<View>()
        if (sells) lines += line(R.drawable.ic_timer, "Pause between auto-dialer calls", "${s.dialerGapSec} seconds") {
            val opts = listOf(3, 5, 10, 15, 30)
            a.pick("Pause between calls", opts.map { "$it seconds" }, opts.indexOf(s.dialerGapSec)) { i -> s.dialerGapSec = opts[i]; draw() }
        }
        lines += line(R.drawable.ic_lock, "Phone permissions", if (a.allAllowed()) if (sells) "Calling, call log, recordings and notifications are allowed" else "Notifications are allowed" else "Something is not allowed yet. Tap to fix it.", if (a.allAllowed()) null else Ui.bad) {
            if (a.allAllowed()) a.toast("Everything is allowed.") else a.allowCalling()
        }
        if (sells) lines += line(R.drawable.ic_mic, "Call recordings", if (s.recFolder.isEmpty()) "Choose the folder, or sync by hand" else "Folder: " + Recordings.folderName(android.provider.DocumentsContract.getTreeDocumentId(android.net.Uri.parse(s.recFolder)))) { a.startActivity(Intent(a, RecordingsActivity::class.java)) }
        lines += line(R.drawable.ic_sync, "Sync now", if (s.lastSync > 0) "Last sync: " + Ist.near(s.lastSync, System.currentTimeMillis()) else "Not synced yet") { a.toast("Syncing…"); a.refresh() }
        group(if (sells) "Calling" else "This phone", *lines.toTypedArray())

        val templates = m.templates("whatsapp") + m.templates("sms")
        val news = ArrayList<View>()
        if (sells) news += line(R.drawable.ic_description, "Message templates", if (templates.isEmpty()) "None yet. Add them in UBOS on the web." else "${templates.size} for WhatsApp and SMS") {
            if (templates.isEmpty()) a.toast("Add templates in UBOS on the web.")
            else a.pick("Message templates", templates.map { (if (it.optString("channel") == "sms") "SMS: " else "WhatsApp: ") + it.optString("name") }, subs = templates.map { it.optString("body") }) { i -> Sheet(a, templates[i].optString("name"), templates[i].optString("body")).padded().open() }
        }
        news += line(R.drawable.ic_notifications, "Notifications", if (s.pushReady) "They arrive at once" else "They arrive about every 15 minutes") { a.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, a.packageName)) }
        group("Messages", *news.toTypedArray())

        group("Account", line(R.drawable.ic_logout, "Log out", if (s.signedInUntil > 0) "Signed in until " + Ist.near(s.signedInUntil, System.currentTimeMillis()) else "You stay signed in on this phone", danger = true) {
            val n = a.queue.waitingCount()
            a.confirm("Log out of UBOS?", (if (sells) "Your calls stop reaching UBOS until you log in again." else "You will not get notifications until you log in again.") + if (n > 0) " $n ${if (n == 1) "call has" else "calls have"} not synced yet." else "", "Log out", danger = true) { a.signOut() }
        })
        if (sells) box.addView(a.gapped(a.label("Only calls with a customer or lead in UBOS are synced, with their recordings. Personal calls stay on this phone.", 13f, Ui.muted).apply { setLineSpacing(0f, 1.15f) }, 20))
        box.addView(a.gapped(a.label("UBOS $APP_VERSION", 13f, Ui.faint), 10))
    }

    private fun group(title: String, vararg lines: View) {
        box.addView(a.section(title))
        box.addView(a.listCard(lines.toList(), 56))
    }

    private fun line(icon: Int, title: String, sub: String, subColor: Int? = null, danger: Boolean = false, click: () -> Unit): View {
        val r = a.row().apply { background = a.pressable(Color.WHITE, 0); setPadding(a.dp(16), a.dp(14), a.dp(12), a.dp(14)); setOnClickListener { click() } }
        r.addView(a.icon(icon, if (danger) Ui.bad else Ui.brand), LinearLayout.LayoutParams(a.dp(24), a.dp(24)))
        val t = a.vertical().apply { setPadding(a.dp(16), 0, a.dp(8), 0) }
        t.addView(a.label(title, 16f, if (danger) Ui.bad else Ui.ink, true))
        t.addView(a.label(sub, 13f, subColor ?: Ui.muted))
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        r.addView(a.icon(R.drawable.ic_chevron_right, Ui.faint), LinearLayout.LayoutParams(a.dp(20), a.dp(20)))
        return r
    }
}
