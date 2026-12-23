package app.ubos.mobile

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/** Follow-up reminders: the phone rings a notification 10 minutes before each follow-up from the last sync. */
object Reminders {
    private const val BEFORE = 10 * 60_000L

    fun plan(ctx: Context) {
        val store = Store(ctx)
        val meta = Meta(store.loadSync())
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val now = System.currentTimeMillis()
        val done = HashSet<String>()
        for (f in meta.followUps) {
            val due = Ist.parse(f.str("dueAt")) ?: continue
            if (due < now - 60_000L || due > now + 26 * 3_600_000L) continue
            val tag = f.getString("id") + "@" + due
            done += tag
            if (tag in store.planned) continue
            val lead = meta.lead(f.str("leadId"))
            val i = Intent(ctx, ReminderReceiver::class.java)
                .putExtra("leadId", f.str("leadId")).putExtra("name", lead?.str("name") ?: "a lead").putExtra("note", f.str("note")).putExtra("due", due)
            val pi = PendingIntent.getBroadcast(ctx, f.getString("id").hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            // Inexact on purpose: exact alarms need a special permission, and a minute either way is fine for a call back.
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, maxOf(now + 5_000L, due - BEFORE), pi)
        }
        store.planned = done
    }

    fun channel(ctx: Context) {
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("followups", "Follow-up reminders", NotificationManager.IMPORTANCE_HIGH))
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (Store(c).token == null) return
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        Reminders.channel(c)
        val leadId = i.getStringExtra("leadId") ?: return
        val open = PendingIntent.getActivity(c, leadId.hashCode(), Intent(c, LeadActivity::class.java).putExtra("id", leadId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val due = i.getLongExtra("due", System.currentTimeMillis())
        val text = "Due " + Ist.time(due) + (i.getStringExtra("note")?.let { " · $it" } ?: "")
        val n = android.app.Notification.Builder(c, "followups").setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("Follow-up: " + (i.getStringExtra("name") ?: "a lead")).setContentText(text).setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true).build()
        c.getSystemService(NotificationManager::class.java).notify(leadId.hashCode(), n)
    }
}
