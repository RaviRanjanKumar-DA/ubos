package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.view.View
import android.widget.LinearLayout
import app.ubos.mobile.Ui.bottomBar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.notice
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work

/** Where the phone keeps its call recordings, syncing by hand, and which calls of the last 7 days have a recording. */
class RecordingsActivity : Activity() {
    private lateinit var store: Store
    private lateinit var queue: Queue
    private lateinit var box: LinearLayout
    private lateinit var now: Btn
    /** The call for which a file is being chosen. */
    private var forCall: String? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        store = Store(this); queue = Queue(this)
        if (store.token == null) { finish(); return }
        forCall = b?.getString("call")
        box = vertical().apply { setPadding(dp(16), dp(12), dp(16), dp(24)) }
        now = primary("Sync calls and recordings", R.drawable.ic_sync) { sync() }
        show(topBar("Call recordings"), scroll(box), bottomBar(now))
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putString("call", forCall) }
    override fun onResume() { super.onResume(); if (!isFinishing) draw() }

    private fun since() = System.currentTimeMillis() - DAYS * 86_400_000L

    private fun draw() {
        box.removeAllViews()
        folder()
        val calls = queue.talked(since())
        if (calls.isEmpty()) { box.addView(empty(R.drawable.ic_mic, "No answered calls in the last 7 days", "Answered calls with your leads and customers appear here with their recordings.")); return }
        val names = Meta(store.loadSync()).leads.associate { it.optString("id") to it.optString("name") }
        box.addView(section("Answered calls, last 7 days", calls.size))
        box.addView(listCard(calls.map { line(it, names[it.leadId]) }, 16))
    }

    private fun folder() {
        val c = card()
        val top = row()
        top.addView(icon(R.drawable.ic_mic, Ui.brand), LinearLayout.LayoutParams(dp(24), dp(24)))
        val t = vertical().apply { setPadding(dp(14), 0, 0, 0) }
        t.addView(label("Recording folder", 16f, Ui.ink, true))
        val chosen = store.recFolder
        t.addView(label(if (chosen.isEmpty()) "Automatic: the phone's usual call folders" else Recordings.folderName(DocumentsContract.getTreeDocumentId(Uri.parse(chosen))), 14f, Ui.muted))
        top.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        c.addView(top)
        if (chosen.isNotEmpty() && !Sync(this).folderOpen()) c.addView(gap(notice(R.drawable.ic_error_outline, "UBOS can no longer open this folder. Choose it again.", null, Ui.bad, Ui.badBg) { choose() }, 12))
        c.addView(gap(label("Choose the folder in which your phone's call recorder saves its files. UBOS takes only the recordings of calls with customers in UBOS. Everything else stays on this phone.", 13f, Ui.muted).apply { setLineSpacing(0f, 1.15f) }, 12))
        c.addView(gap(outline(if (chosen.isEmpty()) "Choose folder" else "Change folder") { choose() }, 14))
        if (chosen.isNotEmpty()) c.addView(gap(quiet("Use automatic again") { use(null) }, 4))
        box.addView(c)
    }

    private fun line(c: QCall, name: String?): View {
        val r = row().apply { setPadding(dp(16), dp(12), dp(8), dp(12)); setBackgroundColor(Color.WHITE) }
        val t = vertical()
        t.addView(label(name ?: c.number, 16f, Ui.ink, true).oneLine())
        t.addView(gap(label(Ist.near(c.startedAt, System.currentTimeMillis()) + " · " + Words.duration(c.talkSec), 14f, Ui.muted).oneLine(), 1))
        val state = c.recState
        val saved = state != null && (state.startsWith("media:") || state.startsWith("file:"))
        val (words, color) = when {
            saved -> "Recording saved in UBOS" to Ui.ok
            state == "none" -> "No recording found on this phone" to Ui.warn
            state == "skipped" -> "The recording is empty or larger than 50 MB" to Ui.warn
            state == "refused" -> "UBOS could not take this recording" to Ui.bad
            else -> "Not looked for yet" to Ui.muted
        }
        t.addView(gap(label(words, 13f, color), 3))
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        if (!saved) r.addView(quiet("Add file") { pickFile(c.externalId) })
        if (c.leadId != null) { r.background = pressable(Color.WHITE, 0); r.setOnClickListener { startActivity(Intent(this, LeadActivity::class.java).putExtra("id", c.leadId)) } }
        return r
    }

    private fun sync() = work(now, { Sync(this).byHand(DAYS) }) { draw(); said() }

    private fun said() {
        val calls = queue.talked(since())
        val with = calls.count { it.recState?.let { s -> s.startsWith("media:") || s.startsWith("file:") } == true }
        toast(if (calls.isEmpty()) "Synced. There are no answered calls with customers in the last 7 days." else "Synced. $with of ${calls.size} answered ${if (calls.size == 1) "call has" else "calls have"} a recording in UBOS.")
    }

    /** Opens at the chosen folder, or at the top of the phone's storage. */
    private fun choose() {
        val from = if (store.recFolder.isEmpty()) DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:") else Uri.parse(store.recFolder).let { DocumentsContract.buildDocumentUriUsingTree(it, DocumentsContract.getTreeDocumentId(it)) }
        start(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).putExtra(DocumentsContract.EXTRA_INITIAL_URI, from).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), FOLDER)
    }
    private fun pickFile(call: String) { forCall = call; start(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("audio/*", "video/3gpp", "video/mp4", "application/octet-stream")), FILE) }
    @Suppress("DEPRECATION")
    private fun start(i: Intent, code: Int) { try { startActivityForResult(i, code) } catch (_: android.content.ActivityNotFoundException) { toast("This phone has no file picker.") } }

    @Deprecated("The plain Android way, without a library")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val uri = data?.data
        if (result != RESULT_OK || uri == null) return
        if (code == FOLDER) use(uri)
        val call = forCall
        if (code == FILE && call != null) { forCall = null; work(now, { Sync(this).attach(call, uri) }) { draw(); toast("Recording saved in UBOS.") } }
    }

    /** Remembers the folder (null = automatic), gives the old one back, and looks for recordings at once. */
    private fun use(uri: Uri?) {
        val old = store.recFolder
        if (uri != null) try { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: SecurityException) { toast("This folder cannot be used. Choose another one."); return }
        store.recFolder = uri?.toString() ?: ""
        if (old.isNotEmpty() && old != store.recFolder) runCatching { contentResolver.releasePersistableUriPermission(Uri.parse(old), Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        draw()
        sync()
    }

    private companion object { const val DAYS = 7; const val FOLDER = 1; const val FILE = 2 }
}
