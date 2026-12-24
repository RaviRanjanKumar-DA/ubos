package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/** One UBOS notification (the same list as the bell on the website). */
data class Notice(val id: String, val type: String, val title: String, val body: String?, val at: Long, val leadId: String?, val url: String?) {
    /** Needs the person now: rings and pops up. Everything else arrives quietly. */
    val urgent get() = type in setOf("lead", "assignment", "task", "call", "message", "mention", "chat", "ticket", "sla", "approval", "reminder", "payment")
}

/** Shows each UBOS notification once on this phone, whether a push or the background sync brought it. */
object Notices {
    private const val TAG = "notice:"

    fun parse(a: JSONArray?): List<Notice> = a.objects().map { Notice(it.getString("id"), it.optString("type"), it.optString("title"), it.str("body"), Ist.parse(it.str("createdAt")) ?: 0L, it.str("leadId"), it.str("url")) }

    /** What to show now: newer than this phone's sign-in, and not shown before. Pure, so it can be tested. */
    fun fresh(all: List<Notice>, seen: Set<String>, from: Long): List<Notice> = all.filter { it.at > from && it.id !in seen }

    @Synchronized
    fun show(ctx: Context, sync: JSONObject) {
        if (!sync.has("notices")) return // an older server
        val store = Store(ctx)
        val all = parse(sync.optJSONArray("notices"))
        // The first list after installing or signing in: only what happened just now, not yesterday's backlog.
        if (store.noticesFrom == 0L) store.noticesFrom = (Ist.parse(sync.str("serverTime")) ?: System.currentTimeMillis()) - 2 * 60_000L
        val new = fresh(all, store.noticesSeen, store.noticesFrom)
        store.noticesSeen = all.map { it.id }.toSet()
        val nm = ctx.getSystemService(NotificationManager::class.java)
        // Read on the website or opened elsewhere: take it off the phone too.
        val open = all.map { TAG + it.id }.toSet()
        nm.activeNotifications.filter { it.tag?.startsWith(TAG) == true && it.tag !in open }.forEach { nm.cancel(it.tag, it.id) }
        if (new.isEmpty() || (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) return
        nm.createNotificationChannel(NotificationChannel("urgent", "Leads, messages and mentions", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel("updates", "Other updates", NotificationManager.IMPORTANCE_DEFAULT))
        for (n in new) one(ctx, nm, n)
    }

    private fun one(ctx: Context, nm: NotificationManager, n: Notice) {
        val i = Intent(ctx, NoticeActivity::class.java).putExtra("id", n.id).putExtra("leadId", n.leadId).putExtra("url", n.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(ctx, n.id.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = android.app.Notification.Builder(ctx, if (n.urgent) "urgent" else "updates").setSmallIcon(R.drawable.ic_launcher_foreground_mono)
            .setContentTitle(n.title).setWhen(n.at).setShowWhen(true).setContentIntent(pi).setAutoCancel(true).setOnlyAlertOnce(true)
        if (n.body != null) b.setContentText(n.body).setStyle(android.app.Notification.BigTextStyle().bigText(n.body))
        // A follow-up reminder takes the place of the phone's own reminder for that lead instead of standing beside it.
        if (n.type == "reminder" && n.leadId != null) nm.notify(n.leadId.hashCode(), b.build()) else nm.notify(TAG + n.id, 0, b.build())
    }
}

/** A tapped notification: marks it read in UBOS and opens the lead here, or anything else on the website. */
class NoticeActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val store = Store(this)
        val leadId = intent.getStringExtra("leadId")
        val url = intent.getStringExtra("url")
        val signedIn = store.token != null && !store.expired()
        intent.getStringExtra("id")?.let { id -> if (signedIn) { val crm = Crm(applicationContext); thread { runCatching { crm.noticeRead(id) } } } }
        val page = SiteMenu.path(url, Web(this).keptMenu()?.web ?: "")
        val to = when {
            !signedIn -> Intent(this, MainActivity::class.java)
            leadId != null -> Intent(this, LeadActivity::class.java).putExtra("id", leadId)
            page != null -> Intent(this, WebActivity::class.java).putExtra("path", page)
            url != null && url.startsWith("http") -> Intent(Intent.ACTION_VIEW, Uri.parse(url))
            else -> Intent(this, MainActivity::class.java)
        }
        runCatching { startActivity(to) }.onFailure { startActivity(Intent(this, MainActivity::class.java)) }
        finish()
    }
}
