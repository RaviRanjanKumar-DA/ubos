package app.ubos.mobile

import android.app.Application
import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Firebase must be ready before a push starts the app, so its settings from the last sync are applied first. */
class UbosApp : Application() {
    override fun onCreate() { super.onCreate(); runCatching { Push.init(this, Store(this).pushConfig) } }
}

/**
 * Wakes this phone at once for new leads, messages and calls to dial. The Firebase settings come from UBOS with the
 * sync, so the app needs no google-services.json. Without them (or without Google Play services) everything still
 * arrives with the 15-minute sync.
 */
object Push {
    private const val RETRY = 10 * 60_000L

    fun init(ctx: Context, config: String): Boolean {
        if (config.isEmpty()) return false
        val c = JSONObject(config)
        val o = FirebaseOptions.Builder().setProjectId(c.getString("projectId")).setGcmSenderId(c.getString("senderId")).setApplicationId(c.getString("appId")).setApiKey(c.getString("apiKey")).build()
        val now = FirebaseApp.getApps(ctx).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
        if (now?.options == o) return true
        now?.delete()
        FirebaseApp.initializeApp(ctx, o)
        return true
    }

    /** After each sync (in the background): gives UBOS this phone's address when it has none, or a changed one. */
    @Synchronized
    fun register(ctx: Context, sync: JSONObject) {
        val store = Store(ctx)
        val config = sync.optJSONObject("push")?.toString() ?: ""
        if (config != store.pushConfig) { store.pushConfig = config; store.pushTried = 0 }
        store.pushReady = config.isNotEmpty() && sync.optBoolean("pushReady") && !store.pushChanged
        if (config.isEmpty() || store.pushReady || System.currentTimeMillis() - store.pushTried < RETRY) return
        store.pushTried = System.currentTimeMillis()
        runCatching {
            init(ctx.applicationContext, config)
            val address = Tasks.await(FirebaseMessaging.getInstance().token, 20, TimeUnit.SECONDS)
            Api.json(store.server, "/mobile/v1/push-token", "POST", store.token ?: return, JSONObject().put("token", address))
            store.pushChanged = false
            store.pushReady = true
        }
    }
}

/** A push says only that something is new; what it is comes from UBOS, never through Google. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val store = Store(this)
        store.pushChanged = true; store.pushTried = 0
        if (store.token != null) SyncJob.soon(this)
    }

    override fun onMessageReceived(m: RemoteMessage) {
        if (Store(this).token == null) return
        // The app is on screen: it reads the news itself, and places a call asked for on the website.
        if (MainActivity.wake()) return
        try { val sync = Sync(this); sync.notifyDials(sync.down()) } catch (_: Exception) { SyncJob.soon(this) }
    }
}
