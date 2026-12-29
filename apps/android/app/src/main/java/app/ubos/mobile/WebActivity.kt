package app.ubos.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.iconButton
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.work
import java.util.UUID
import kotlin.concurrent.thread

/**
 * A page of the website inside the app, already signed in. The website leaves out its own menu and bars here
 * (AppShell looks for "UBOS-Android" in the browser's name). Files are saved to Downloads, pages can be printed or
 * saved as PDF, links to other sites open outside, and phone numbers are called through the app.
 */
class WebActivity : Activity() {
    private lateinit var store: Store
    private lateinit var title: TextView
    private lateinit var bar: ProgressBar
    private lateinit var body: FrameLayout
    private lateinit var cover: FrameLayout
    private var page: WebView? = null
    /** Where the website lives, once known. */
    private var web = ""
    private var path = "/app/dashboard"
    private var renewedAt = 0L
    /** An older UBOS cannot sign the app in: the website's own sign-in is shown then. */
    private var ownSignIn = false
    private var forgetHistory = false
    private var files: ValueCallback<Array<Uri>>? = null
    private var place: Pair<String, GeolocationPermissions.Callback>? = null
    private var media: PermissionRequest? = null
    private var toCall: Pair<String, String>? = null
    private val secret = UUID.randomUUID().toString()
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable { override fun run() { listen(); handler.postDelayed(this, 10_000) } }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this)
        if (store.token == null || store.expired()) { finish(); return }
        path = b?.getString("path") ?: intent.getStringExtra("path") ?: path
        web = Web(this).keptMenu()?.web ?: ""
        val top = topBar(intent.getStringExtra("title") ?: "UBOS", iconButton(R.drawable.ic_sync, "Load again") { again() }) { finish() }
        title = (0 until top.childCount).map(top::getChildAt).filterIsInstance<TextView>().first()
        body = FrameLayout(this)
        cover = FrameLayout(this)
        body.addView(cover)
        bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { progressTintList = ColorStateList.valueOf(Ui.saffron); progressBackgroundTintList = ColorStateList.valueOf(Color.TRANSPARENT); visibility = View.GONE }
        body.addView(bar, FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP))
        show(top, body)
        start()
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putString("path", path) }

    // ── Opening a page ──

    /** Signs in and opens the page. */
    private fun start() {
        waiting()
        val w = Web(this)
        work({ try { w.session() } catch (e: ApiError) { if (e.status == 404) null else throw e } }, ::problem) { s ->
            if (s != null) web = s.web.trimEnd('/') else { ownSignIn = true; if (web.isEmpty()) web = store.loadSync()?.optJSONObject("chat")?.str("url")?.substringBefore("/app/") ?: "" }
            if (web.isEmpty()) { problem("The website's address is not known yet. Try again after the next sync."); return@work }
            forgetHistory = true
            val v = page ?: browser().also { page = it; body.addView(it, 0) }
            v.loadUrl(if (s == null) web + path else "$web/login/callback?org=${Uri.encode(s.org)}&to=${Uri.encode(path)}" + ((intent.getStringExtra("line") ?: store.workspaceId)?.let { "&ws=${Uri.encode(it)}" } ?: ""))
        }
    }

    private fun again() { val v = page; if (v == null || cover.visibility == View.VISIBLE) start() else v.reload() }

    private fun waiting() { cover.removeAllViews(); cover.setBackgroundColor(Ui.bg); cover.addView(loading(5).apply { setPadding(dp(16), dp(16), dp(16), 0) }); cover.visibility = View.VISIBLE }

    private fun problem(said: String) {
        cover.removeAllViews()
        cover.setBackgroundColor(Ui.bg)
        cover.addView(empty(R.drawable.ic_cloud_off, "This page could not be opened", said, "Try again") { start() })
        cover.visibility = View.VISIBLE
        bar.visibility = View.GONE
    }

    /** The website sent the person to its sign-in page: the session ended there. It is renewed once, not in a circle. */
    private fun signedOut() {
        if (System.currentTimeMillis() - renewedAt < 20_000) { problem("You were signed out. Log out of the app and log in again."); return }
        renewedAt = System.currentTimeMillis()
        waiting()
        work({ Web(this).session(true) }, ::problem) { start() }
    }

    // ── The browser inside ──

    private fun ours(u: Uri?) = u != null && web.isNotEmpty() && Uri.parse(web).let { it.scheme == u.scheme && it.authority == u.authority }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    private fun browser() = WebView(this).apply {
        layoutParams = FrameLayout.LayoutParams(-1, -1)
        setBackgroundColor(Ui.bg)
        settings.apply {
            javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false
            setSupportMultipleWindows(true); javaScriptCanOpenWindowsAutomatically = false; mediaPlaybackRequiresUserGesture = true
            userAgentString = "$userAgentString ${Web.AGENT}"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        addJavascriptInterface(Bridge(), "UbosApp")
        webViewClient = Pages()
        webChromeClient = Chrome()
        setDownloadListener { url, agent, disposition, mime, _ -> fetch(url, agent, disposition, mime) }
    }

    private inner class Pages : WebViewClient() {
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
            if (!r.isForMainFrame || ours(r.url)) return false
            outside(r.url); return true
        }

        override fun doUpdateVisitedHistory(v: WebView, url: String, reload: Boolean) {
            val u = Uri.parse(url)
            if (!ours(u)) return
            if (forgetHistory && u.path != "/login/callback") { forgetHistory = false; v.clearHistory() }
            if (u.path == "/login" && !ownSignIn) { signedOut(); return }
            if (u.path?.startsWith("/login") != true) path = (u.encodedPath ?: "/") + (u.encodedQuery?.let { "?$it" } ?: "")
        }

        override fun onPageFinished(v: WebView, url: String) {
            if (ours(Uri.parse(url))) v.evaluateJavascript(SCRIPT.replace("SECRET", secret), null)
        }

        override fun onPageCommitVisible(v: WebView, url: String) { if (ours(Uri.parse(url))) cover.visibility = View.GONE }

        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) { if (r.isForMainFrame) problem("No connection. Try again when you are online.") }

        /** The phone ran out of memory for the page: it is opened again when the person asks, and the app stays alive. */
        override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
            (v.parent as? ViewGroup)?.removeView(v); v.destroy(); if (page === v) page = null
            problem("The page was closed because the phone is low on memory."); return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onProgressChanged(v: WebView, p: Int) { bar.progress = p; bar.visibility = if (p < 100) View.VISIBLE else View.GONE }
        override fun onReceivedTitle(v: WebView, t: String?) { val name = t?.substringBefore(" | ")?.trim(); if (!name.isNullOrEmpty() && !name.startsWith("http") && " | " in t) title.text = name }

        /** "Open in a new tab": our own pages open on top of this one, everything else outside the app. */
        override fun onCreateWindow(v: WebView, dialog: Boolean, gesture: Boolean, m: Message): Boolean {
            if (!gesture) return false
            val catcher = WebView(this@WebActivity)
            catcher.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(w: WebView, r: WebResourceRequest): Boolean {
                    if (ours(r.url)) open(this@WebActivity, r.url.toString().removePrefix(web), null) else outside(r.url)
                    w.post { w.destroy() }; return true
                }
            }
            (m.obj as WebView.WebViewTransport).webView = catcher
            m.sendToTarget()
            return true
        }

        override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
            files?.onReceiveValue(null); files = cb
            val kinds = p.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }
            val pictures = kinds.isEmpty() || kinds.any { it.startsWith("image/") || it.lowercase() in setOf(".jpg", ".jpeg", ".png") }
            if (pictures && Build.VERSION.SDK_INT >= 29 && packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) photoOrFile { choose(kinds, p) } else choose(kinds, p)
            return true
        }

        private fun choose(kinds: List<String>, p: FileChooserParams) {
            val i = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(if (kinds.isNotEmpty() && kinds.all { it.startsWith("image/") }) "image/*" else "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            try { @Suppress("DEPRECATION") startActivityForResult(i, FILE) } catch (_: Exception) { noFile(); toast("No app on this phone can choose files.") }
        }

        /** A class video in full screen: over the whole phone, lying down, and the screen stays on. */
        override fun onShowCustomView(v: View, cb: CustomViewCallback) {
            if (full != null) { cb.onCustomViewHidden(); return }
            full = v to cb
            v.setBackgroundColor(Color.BLACK)
            (window.decorView as ViewGroup).addView(v, ViewGroup.LayoutParams(-1, -1))
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            bars(false)
        }

        override fun onHideCustomView() = endFull()

        override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
            if (!ours(Uri.parse(origin))) { cb.invoke(origin, false, false); return }
            if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) { cb.invoke(origin, true, false); return }
            place = origin to cb
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), PLACE)
        }

        override fun onPermissionRequest(r: PermissionRequest) {
            val need = r.resources.mapNotNull { PHONE_SIDE[it] }
            if (!ours(r.origin) || need.size != r.resources.size) { r.deny(); return }
            if (need.all(::has)) { r.grant(r.resources); return }
            media?.deny(); media = r
            requestPermissions(need.toTypedArray(), MEDIA)
        }
    }

    /** What is shown in full screen, and how the page is told that it ended. */
    private var full: Pair<View, WebChromeClient.CustomViewCallback>? = null

    private fun endFull() {
        val (v, cb) = full ?: return
        full = null
        (window.decorView as ViewGroup).removeView(v)
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        bars(true)
        cb.onCustomViewHidden()
    }

    @Suppress("DEPRECATION")
    private fun bars(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) window.insetsController?.apply {
            systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (on) show(WindowInsets.Type.systemBars()) else hide(WindowInsets.Type.systemBars())
        } else window.decorView.apply {
            val hide = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            systemUiVisibility = if (on) systemUiVisibility and hide.inv() else systemUiVisibility or hide
        }
    }

    // ── A paper or picture for the page: from the camera or from the phone ──

    /** Where the camera puts the photo it is taking. */
    private var photo: Uri? = null

    /** The page is told that nothing was chosen; without an answer its button would stay dead. */
    private fun noFile() { files?.onReceiveValue(null); files = null }

    private fun photoOrFile(choose: () -> Unit) {
        val s = Sheet(this, "Add a file").padded()
        var chosen = false
        fun way(name: String, icon: Int, go: () -> Unit) = s.box.addView(outline(name, icon) { chosen = true; s.dismiss(); go() }, Ui.lp().apply { bottomMargin = dp(10) })
        way("Take a photo", R.drawable.ic_photo_camera) { if (has(Manifest.permission.CAMERA)) takePhoto() else requestPermissions(arrayOf(Manifest.permission.CAMERA), PHOTO) }
        way("Choose from this phone", R.drawable.ic_description, choose)
        s.setOnDismissListener { if (!chosen) noFile() }
        s.open()
    }

    private fun takePhoto() {
        val v = ContentValues().apply { put(MediaStore.Images.Media.DISPLAY_NAME, "UBOS ${System.currentTimeMillis()}.jpg"); put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg") }
        val u = runCatching { contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v) }.getOrNull()
        photo = u
        val i = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, u).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try { requireNotNull(u); @Suppress("DEPRECATION") startActivityForResult(i, PHOTO) } catch (_: Exception) { dropPhoto(); noFile(); toast("The camera could not be opened.") }
    }

    /** An empty place in the gallery is taken away again. */
    private fun dropPhoto() { photo?.let { u -> runCatching { contentResolver.delete(u, null, null) } }; photo = null }

    private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(c: Int, p: Array<out String>, g: IntArray) {
        when (c) {
            PLACE -> { place?.let { (origin, cb) -> cb.invoke(origin, has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION), false) }; place = null }
            MEDIA -> { media?.let { r -> if (r.resources.mapNotNull { PHONE_SIDE[it] }.all(::has)) r.grant(r.resources) else r.deny() }; media = null }
            PHOTO -> if (has(Manifest.permission.CAMERA)) takePhoto() else { noFile(); toast("Allow the camera to take a photo.") }
            CALL -> { val n = toCall; toCall = null; if (n != null && has(Manifest.permission.CALL_PHONE)) Calls.place(this, n.first, n.second) }
        }
    }

    @Deprecated("The activity result library would be the only other way")
    override fun onActivityResult(c: Int, result: Int, d: Intent?) {
        if (c == PHOTO) {
            val u = photo
            if (result == RESULT_OK && u != null) { files?.onReceiveValue(arrayOf(u)); files = null; photo = null } else { dropPhoto(); noFile() }
            return
        }
        if (c != FILE) return
        val many = d?.clipData?.let { k -> (0 until k.itemCount).map { k.getItemAt(it).uri } } ?: listOfNotNull(d?.data)
        files?.onReceiveValue(if (result == RESULT_OK && many.isNotEmpty()) many.toTypedArray() else null); files = null
    }

    // ── Leaving the page ──

    private fun outside(u: Uri) {
        if (u.scheme == "tel") { call(u.schemeSpecificPart, ""); return }
        if (u.scheme !in setOf("http", "https", "mailto", "sms", "smsto", "whatsapp", "geo", "upi", "market")) return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, u)) }.onFailure { toast("No app on this phone can open this link.") }
    }

    private fun call(number: String, lead: String) {
        if (has(Manifest.permission.CALL_PHONE)) Calls.place(this, number, lead) else { toCall = number to lead; requestPermissions(arrayOf(Manifest.permission.CALL_PHONE), CALL) }
    }

    /** "Call" on a page asks this phone to dial: the request is fetched while the page is open, as on the app's own screens. */
    private var listening = false
    private fun listen() {
        if (listening) return
        listening = true
        thread {
            val dial = runCatching { Sync(this).down() }.getOrNull()
            listening = false
            runOnUiThread { if (dial != null && dial.length() > 0 && !isFinishing) { val d = dial.getJSONObject(0); call(d.getString("number"), d.optString("leadId")) } }
        }
    }

    override fun onResume() { super.onResume(); front = this; page?.onResume(); handler.postDelayed(tick, 10_000) }
    override fun onPause() { super.onPause(); if (front === this) front = null; page?.onPause(); handler.removeCallbacks(tick); CookieManager.getInstance().flush() }
    override fun onDestroy() { super.onDestroy(); files?.onReceiveValue(null); page?.let { (it.parent as? ViewGroup)?.removeView(it); it.destroy() }; page = null }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("The manifest keeps the classic back button for this screen")
    override fun onBackPressed() { if (full != null) { endFull(); return }; val v = page; if (v != null && cover.visibility != View.VISIBLE && v.canGoBack()) v.goBack() else finish() }

    // ── Files and printing ──

    /** Called by SCRIPT below. The secret keeps frames of other sites inside a page from using it. */
    private inner class Bridge {
        @JavascriptInterface fun save(key: String, name: String, mime: String, base64: String) {
            if (key != secret) return
            val bytes = runCatching { Base64.decode(base64, Base64.DEFAULT) }.getOrNull() ?: return
            keep(name, mime, bytes)
        }
        @JavascriptInterface fun print(key: String) {
            if (key != secret) return
            runOnUiThread { page?.let { v -> val name = title.text.toString().ifEmpty { "UBOS" }; getSystemService(PrintManager::class.java).print(name, v.createPrintDocumentAdapter(name), null) } }
        }
    }

    private fun keep(raw: String, mime: String, bytes: ByteArray) {
        val name = raw.replace(Regex("""[\\/:*?"<>|\u0000-\u001f]"""), "_").trim('.', ' ').ifEmpty { "UBOS file" }.take(120)
        val type = mime.substringBefore(';').ifEmpty { "application/octet-stream" }
        val uri = runCatching {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, type) }
                contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!.also { u -> contentResolver.openOutputStream(u)!!.use { it.write(bytes) } }
            } else { java.io.File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name).writeBytes(bytes); null }
        }
        runOnUiThread {
            if (isFinishing) return@runOnUiThread
            if (uri.isFailure) { toast("The file could not be saved. Check the free space on your phone."); return@runOnUiThread }
            val u = uri.getOrNull()
            if (u == null) { toast("Saved: $name"); return@runOnUiThread }
            val s = Sheet(this, "Saved to Downloads", name).padded()
            val r = LinearLayout(this)
            fun send(i: Intent, none: String) { s.dismiss(); runCatching { startActivity(i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }.onFailure { toast(none) } }
            r.addView(outline("Share", R.drawable.ic_share) { send(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, u), null), "Nothing on this phone can share it.") }, LinearLayout.LayoutParams(0, -2, 1f))
            r.addView(primary("Open", R.drawable.ic_open_in_new) { send(Intent(Intent.ACTION_VIEW).setDataAndType(u, type), "No app on this phone can open this file.") }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(10) })
            s.box.addView(r)
            s.open()
        }
    }

    /** A file the website or UBOS sends as a download. */
    private fun fetch(url: String, agent: String?, disposition: String?, mime: String?) {
        val u = Uri.parse(url)
        if (u.scheme != "https" && u.scheme != "http") return // blob: files come through SCRIPT
        runCatching {
            val name = android.webkit.URLUtil.guessFileName(url, disposition, mime)
            val r = DownloadManager.Request(u).setTitle(name).setMimeType(mime).addRequestHeader("User-Agent", agent ?: Web.AGENT).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            CookieManager.getInstance().getCookie(url)?.let { r.addRequestHeader("Cookie", it) }
            if (Build.VERSION.SDK_INT >= 29) r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name) else r.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
            getSystemService(DownloadManager::class.java).enqueue(r)
        }.onSuccess { toast("Downloading…") }.onFailure { toast("The file could not be downloaded.") }
    }

    companion object {
        private const val FILE = 1; private const val PLACE = 2; private const val MEDIA = 3; private const val CALL = 4; private const val PHOTO = 5
        private val PHONE_SIDE = mapOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA, PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO)
        @Volatile private var front: WebActivity? = null

        /** A push arrived while a page is open: a call asked for on it starts at once. */
        fun wake(): Boolean { val a = front ?: return false; a.runOnUiThread { a.listen() }; return true }

        /** `line`: the business line the page belongs to, for pages that open only inside their own. */
        fun open(ctx: Context, path: String, title: String?, line: String? = null) = ctx.startActivity(Intent(ctx, WebActivity::class.java).putExtra("path", path).putExtra("title", title).putExtra("line", line))

        /**
         * Pages make files in the browser and "click" a blob: link, which a page inside an app cannot save. This hands
         * such files, and printing, to the app.
         */
        private const val SCRIPT = """(function(){
if (window.__ubosApp) return; window.__ubosApp = true;
var made = new Map(), make = URL.createObjectURL.bind(URL);
URL.createObjectURL = function (b) { var u = make(b); if (b instanceof Blob) { made.set(u, b); if (made.size > 40) made.delete(made.keys().next().value); } return u; };
function save(a) { var b = made.get(a.href); if (!b) return false; var r = new FileReader();
  r.onload = function () { UbosApp.save('SECRET', a.download || document.title.split(' | ')[0], b.type || '', String(r.result).split(',')[1] || ''); }; r.readAsDataURL(b); return true; }
var click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (this.href.indexOf('blob:') === 0 && save(this)) return; click.call(this); };
document.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[href^="blob:"]'); if (a && save(a)) e.preventDefault(); }, true);
window.print = function () { UbosApp.print('SECRET'); };
})();"""
    }
}

/** Starts a phone call, remembering the lead so the call lands on it in UBOS. */
object Calls {
    fun place(a: Activity, number: String, leadId: String) {
        val store = Store(a)
        store.dialNumber = Phones.key(number); store.dialLead = leadId
        try { a.startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number"))) } catch (_: Exception) { with(Ui) { a.toast("This phone cannot make calls.") } }
    }
}
