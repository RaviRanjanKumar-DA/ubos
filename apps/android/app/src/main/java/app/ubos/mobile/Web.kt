package app.ubos.mobile

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebStorage
import org.json.JSONArray
import org.json.JSONObject

/** One page of the website's menu. */
data class Page(val href: String, val label: String, val icon: String, val group: String)

/** The website's menu for this person, as UBOS sent it. Pure, so it can be tested. */
class SiteMenu(private val j: JSONObject) {
    val web: String get() = j.optString("web").trimEnd('/')
    val workspaceId: String? get() = j.str("workspaceId")
    val organizationView: Boolean get() = j.optBoolean("organizationView")
    val workspaces: List<JSONObject> get() = j.optJSONArray("workspaces").objects()
    val workspaceName: String get() = workspaces.firstOrNull { it.optString("id") == workspaceId }?.optString("name") ?: "All business lines"
    val canCustomers: Boolean get() = j.optBoolean("canCustomers")
    /** Titles with their pages; the first group has no title on the website. */
    val groups: List<Pair<String, List<Page>>> = j.optJSONArray("groups").objects().map { g ->
        val title = g.str("title") ?: "Overview"
        title to g.optJSONArray("items").objects().map { Page(it.optString("href"), it.optString("label"), it.optString("icon"), g.optString("id")) }
    }
    val pages: List<Page> = groups.flatMap { it.second }

    /** The pages on Home: the ones this person put there, else the most used ones their role opens. */
    fun home(pinned: List<String>?, room: Int): List<Page> {
        val by = pages.associateBy { it.href }
        return (pinned ?: USUAL).mapNotNull { by[it] }.take(room)
    }

    companion object {
        private val USUAL = listOf("/app/dashboard", "/app/inbox", "/app/customers", "/app/calendar", "/app/me/attendance", "/app/reports", "/app/orders", "/app/invoices", "/app/tickets", "/app/chat", "/app/projects", "/app/goals")
        /** `/app/leads/<id>` opens the app's own lead screen. */
        fun leadId(link: String?): String? = link?.let { Regex("""/app/leads/([0-9a-fA-F-]{36})(?:[/?#].*)?$""").find(it) }?.groupValues?.get(1)
        /** The path of a link to our own website ("/app/…", or the full address), null for any other address. */
        fun path(link: String?, web: String): String? = when {
            link == null -> null
            link.startsWith("/") && !link.startsWith("//") -> link
            web.isNotEmpty() && (link == web || link.startsWith("$web/")) -> link.removePrefix(web).ifEmpty { "/" }
            else -> null
        }
    }
}

/**
 * The website, signed in as this phone: UBOS gives a paired phone one website session, whose cookies the pages inside
 * the app use, and whose token the app's own screens use for the website's API.
 */
class Web(ctx: Context) {
    private val store = Store(ctx)
    class Session(val org: String, val web: String, val token: String, val until: Long)

    /** The session, renewed when it is about to end. Call it off the main thread. */
    fun session(fresh: Boolean = false): Session = synchronized(LOCK) {
        val token = store.token ?: throw ApiError(401, "NOT_PAIRED", "This phone is not paired")
        now?.takeIf { !fresh && it.until > System.currentTimeMillis() }?.let { return it }
        val (j, cookies) = Api.signIn(store.server, "/mobile/v1/web-session", token)
        val s = Session(j.getString("org"), j.getString("web"), j.getString("accessToken"), System.currentTimeMillis() + (j.optLong("expiresInSec", 900) - 120) * 1000)
        // Signed out while this was on its way: the cookies of the old person must not stay.
        if (store.token != token) throw ApiError(401, "NOT_PAIRED", "This phone is not paired")
        val jar = CookieManager.getInstance()
        cookies.forEach { jar.setCookie(store.server.trimEnd('/') + "/api/v1/auth", it) }
        jar.flush()
        now = s
        s
    }

    /** The website's API. A session ended on the server is renewed once. */
    private fun <T> call(fn: (Session) -> T): T = try { fn(session()) } catch (e: ApiError) { if (e.status != 401 || e.code == "PHONE_SIGN_IN_AGAIN" || e.code == "DEVICE_REVOKED") throw e; fn(session(true)) }
    fun get(path: String): JSONObject = call { Api.web(store.server, it.org, path, "GET", it.token, workspace = store.workspaceId) }
    fun post(path: String, body: JSONObject): JSONObject = call { Api.web(store.server, it.org, path, "POST", it.token, body, store.workspaceId) }
    fun list(path: String): JSONArray = call { Api.webList(store.server, it.org, path, it.token, store.workspaceId) }

    /** Reads the menu and keeps it, so it is there at once next time and without internet. */
    fun menu(): SiteMenu {
        val j = Api.json(store.server, "/mobile/v1/menu", "GET", store.token ?: throw ApiError(401, "NOT_PAIRED", "This phone is not paired"), null, store.workspaceId)
        store.keep("menu", j.toString())
        return SiteMenu(j)
    }
    fun keptMenu(): SiteMenu? = store.kept("menu")?.let { runCatching { SiteMenu(JSONObject(it)) }.getOrNull() }

    companion object {
        private val LOCK = Any()
        @Volatile private var now: Session? = null
        const val AGENT = "UBOS-Android/$APP_VERSION"

        /** Signing out: nothing of this person stays behind in the pages. */
        fun forget() {
            now = null
            Handler(Looper.getMainLooper()).post { runCatching { CookieManager.getInstance().apply { removeAllCookies(null); flush() }; WebStorage.getInstance().deleteAllData() } }
        }
    }
}
