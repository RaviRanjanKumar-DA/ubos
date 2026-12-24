package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ask.pickFollowUp
import app.ubos.mobile.Ui.avatar
import app.ubos.mobile.Ui.caption
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.divider
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.empty
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.listCard
import app.ubos.mobile.Ui.loading
import app.ubos.mobile.Ui.notice
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.quiet
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.segments
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.statusTag
import app.ubos.mobile.Ui.tag
import app.ubos.mobile.Ui.tags
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.tonal
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** One lead: call, WhatsApp, SMS, remarks, stage, status, follow-ups, calls with recordings and the whole journey. */
class LeadActivity : Activity() {
    private lateinit var id: String
    private lateinit var box: LinearLayout
    private var lead: JSONObject? = null
    private var error: String? = null
    private var tab = 0

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        id = intent.getStringExtra("id") ?: run { finish(); return }
        box = vertical().apply { setPadding(dp(16), dp(16), dp(16), dp(24)) }
        // Quotes, invoices, tickets, documents: everything the website shows for this lead.
        show(topBar("Lead", quiet("Full page", R.drawable.ic_open_in_new) { WebActivity.open(this, "/app/leads/$id", null) }), scroll(box))
        render()
    }

    override fun onResume() { super.onResume(); if (!isFinishing) load() }

    private fun load(): Unit = work({ Crm(this).lead(id) }, { error = it; render() }) { lead = it; error = null; render() }

    private fun stageName(l: JSONObject, sid: String?) = stages(l).firstOrNull { it.optString("id") == sid }?.optString("name")
    private fun stages(l: JSONObject) = l.optJSONObject("pipeline")?.optJSONArray("stages").objects()

    private fun render() {
        box.removeAllViews()
        val l = lead
        val m = Meta(Store(this).loadSync())
        if (l == null) {
            // What the last sync knows is shown at once, so the customer can be called even without internet.
            val known = m.lead(id)
            if (known != null) box.addView(head(known, known.str("phoneDisplay"), known.str("stage"), m, false))
            val e = error
            when {
                e == null -> box.addView(gap(loading(4), 16))
                known != null -> box.addView(gap(notice(R.drawable.ic_cloud_off, "$e You can still call.", "Retry") { error = null; render(); load() }, 16))
                else -> box.addView(empty(R.drawable.ic_error_outline, "This lead could not be opened", e, "Try again") { error = null; render(); load() })
            }
            return
        }
        error?.let { box.addView(notice(R.drawable.ic_cloud_off, it, "Retry") { load() }, Ui.lp().apply { bottomMargin = dp(12) }) }
        box.addView(head(l, l.str("mobile"), stageName(l, l.str("stageId")), m, l.optBoolean("canUpdate")))
        box.addView(gap(segments(listOf("Overview", "History"), tab) { tab = it; render() }, 16))
        if (tab == 0) overview(l, m) else history(l)
    }

    /** Name, tags and the buttons used on every call. */
    private fun head(l: JSONObject, phone: String?, stage: String?, m: Meta, canUpdate: Boolean): View {
        val c = card().apply { background = Waves(this@LeadActivity, 18, 18) }
        val r = row()
        r.addView(avatar(l.optString("name"), 56))
        val t = vertical().apply { setPadding(dp(14), 0, 0, 0) }
        t.addView(label(l.optString("name"), 20f, Color.WHITE, true).apply { maxLines = 2 })
        phone?.let { t.addView(label(it, 15f, Color.WHITE)) }
        listOfNotNull(l.str("city"), l.optJSONObject("workspace")?.str("name")).joinToString(" · ").takeIf { it.isNotEmpty() }?.let { t.addView(label(it, 14f, Ui.pale).oneLine()) }
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        c.addView(r)
        val marks = listOfNotNull(stage?.let { tag(it) }, l.str("status")?.let { statusTag(it) }, l.optInt("score").takeIf { it > 0 }?.let { tag("Score $it", Ui.ok, Ui.okBg) })
        if (marks.isNotEmpty()) c.addView(gap(tags(marks), 12))

        val dial = l.str("dialNumber")
        // When a person's role hides numbers, the phone still dials, but WhatsApp and SMS would show the number.
        val masked = dial == null || Phones.key(phone) != Phones.key(dial)
        val acts = LinearLayout(this)
        fun act(icon: Int, name: String, fg: Int, fill: Int, click: () -> Unit) = acts.addView(vertical().apply {
            gravity = Gravity.CENTER_HORIZONTAL; contentDescription = name; background = pressable(Color.TRANSPARENT, 12); setPadding(0, dp(4), 0, dp(4)); setOnClickListener { click() }
            addView(icon(icon, fg).apply { scaleType = ImageView.ScaleType.CENTER; background = round(fill, 26) }, LinearLayout.LayoutParams(dp(52), dp(52)))
            addView(caption(name, 12f, Color.WHITE).apply { setPadding(0, dp(6), 0, 0) })
        }, LinearLayout.LayoutParams(0, -2, 1f))
        fun hidden(off: Boolean, why: String) = if (dial == null) { toast("This lead has no mobile number."); true } else if (masked) { toast("Numbers are hidden for your role."); true } else if (off) { toast(why); true } else false
        act(R.drawable.ic_call, "Call", Ui.brandDeep, Ui.saffron) { if (dial != null) call(dial) else toast("This lead has no mobile number.") }
        act(R.drawable.ic_chat, "WhatsApp", Ui.wa, Ui.waBg) { if (!hidden(l.optBoolean("whatsappOptOut"), "This customer asked not to get WhatsApp messages.")) message(l, "whatsapp", dial!!) }
        act(R.drawable.ic_sms, "SMS", Ui.info, Ui.infoBg) { if (!hidden(l.optBoolean("smsOptOut"), "This customer asked not to get SMS.")) message(l, "sms", dial!!) }
        if (canUpdate) act(R.drawable.ic_edit_note, "Remark", Ui.warn, Ui.warnBg) { addRemark() }
        c.addView(gap(acts, 16))
        return c
    }

    // ── Overview ──

    private fun overview(l: JSONObject, m: Meta) {
        val ws = l.optJSONObject("workspace")?.optString("id")
        val canUpdate = l.optBoolean("canUpdate")
        if (canUpdate) {
            val r = LinearLayout(this)
            r.addView(Select(this, "Stage", stageName(l, l.str("stageId"))) { changeStage(l, m) }, LinearLayout.LayoutParams(0, -2, 1f))
            val statuses = m.options(ws, "lead_status")
            if (statuses.isNotEmpty()) {
                val at = statuses.indexOfFirst { it.optString("value") == l.str("status") }
                r.addView(Select(this, "Status", statuses.getOrNull(at)?.optString("label") ?: l.str("status")?.let(Words::pretty), "None") {
                    pick("Lead status", statuses.map { it.optString("label") } + "None", if (l.str("status") == null) statuses.size else at) { i ->
                        val v = statuses.getOrNull(i)?.optString("value")
                        work({ Crm(this).status(id, v) }) { toast("Status saved"); load() }
                    }
                }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(12) })
            }
            box.addView(gap(r, 16))
        }

        box.addView(section("Follow-ups"))
        val open = l.optJSONArray("followUps").objects().filter { it.str("doneAt") == null }
        val c = listCard(emptyList())
        val now = System.currentTimeMillis()
        if (open.isEmpty()) c.addView(label("No follow-up planned.", 14f, Ui.muted).apply { setPadding(dp(16), dp(14), dp(16), dp(if (canUpdate) 4 else 14)) })
        for (f in open) {
            val r = row().apply { setPadding(dp(16), dp(12), dp(12), dp(12)) }
            val t = vertical()
            t.addView(dueLine(Ist.parse(f.str("dueAt")) ?: 0L, now))
            f.str("note")?.let { t.addView(gap(label(it, 15f, Ui.ink), 3)) }
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            if (canUpdate) {
                lateinit var b: Btn
                b = tonal("Done", R.drawable.ic_check) { work(b, { Crm(this).followUpDone(f.getString("id"), "Done") }) { toast("Follow-up done"); load() } }
                r.addView(b)
            }
            c.addView(r); if (canUpdate) c.addView(divider())
        }
        if (canUpdate) c.addView(Btn(this, "Plan a follow-up", R.drawable.ic_add, Ui.brand, Color.TRANSPARENT, null) { planFollowUp() })
        box.addView(c)

        box.addView(section("Details"))
        val d = card(0).apply { setPadding(dp(16), dp(6), dp(16), dp(6)) }
        fun line(k: String, v: String?) {
            if (v.isNullOrBlank()) return
            if (d.childCount > 0) d.addView(divider())
            d.addView(LinearLayout(this).apply { setPadding(0, dp(10), 0, dp(10)); addView(label(k, 14f, Ui.muted).apply { setPadding(0, 0, dp(10), 0) }, LinearLayout.LayoutParams(dp(124), -2)); addView(label(v, 15f, Ui.ink).apply { setTextIsSelectable(true) }, LinearLayout.LayoutParams(0, -2, 1f)) })
        }
        line("Customer ID", l.str("customerCode"))
        line("Email", l.str("email"))
        line("Source", l.str("source")?.let(Words::pretty))
        line("Owner", l.optJSONObject("owner")?.str("name"))
        line("Added", Ist.parse(l.str("createdAt"))?.let { Ist.dateTime(it) })
        line("Last call", l.str("lastDisposition")?.let(Words::pretty))
        val labels = m.fields(ws).associate { it.optString("key") to it.optString("label") }
        val money = m.fields(ws).filter { it.optString("type") == "currency" }.map { it.optString("key") }
        l.optJSONObject("customFields")?.let { cf -> for (k in cf.keys()) { val v = cf.opt(k); if (v != null && v != JSONObject.NULL) line(labels[k] ?: Words.pretty(k), if (v is org.json.JSONArray) v.strings().joinToString(", ") else if (k in money && v.toString().toDoubleOrNull() != null) Words.rupees(v.toString().toDouble()) else if (v is Boolean) (if (v) "Yes" else "No") else v.toString()) } }
        box.addView(d)
    }

    // ── Calls and history ──

    private fun history(l: JSONObject) {
        val calls = l.optJSONArray("calls").objects()
        val now = System.currentTimeMillis()
        if (calls.isNotEmpty()) {
            box.addView(section("Calls", calls.size))
            val c = card(0)
            calls.take(20).forEachIndexed { i, x ->
                if (i > 0) c.addView(divider().apply { (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(68) })
                val answered = x.optBoolean("answered")
                val r = row().apply { setPadding(dp(16), dp(12), dp(16), dp(12)) }
                r.addView(callIcon(x.optString("direction"), answered))
                val t = vertical().apply { setPadding(dp(12), 0, 0, 0) }
                t.addView(label(Words.result(x.optInt("talkSec"), answered, x.str("disposition")), 15f, Ui.ink, true))
                t.addView(label(Ist.near(Ist.parse(x.str("startedAt")) ?: 0L, now), 14f, Ui.muted))
                recording(x.str("recording"))?.let { t.addView(gap(recordingLine(it), 3)) }
                r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
                c.addView(r)
            }
            box.addView(c)
        }
        val list = l.optJSONArray("activities").objects().take(60)
        box.addView(section("History"))
        if (list.isEmpty()) { box.addView(empty(R.drawable.ic_history, "Nothing yet", "Calls, remarks and changes will appear here.")); return }
        val c = card()
        list.forEachIndexed { i, x -> c.addView(journey(l, x, i == list.lastIndex, now)) }
        box.addView(c)
    }

    /** One step of the journey, on a line that joins it to the next. */
    private fun journey(l: JSONObject, a: JSONObject, last: Boolean, now: Long): View {
        val data = a.optJSONObject("data")
        val type = a.optString("type")
        val title = when (type) {
            "call" -> "Call" + (a.str("disposition")?.let { " · " + Words.pretty(it) } ?: "") + (if ((a.optInt("durationSec")) > 0) " · " + Words.duration(a.optInt("durationSec")) else "")
            "remark" -> "Remark"
            "stage" -> "Moved from " + (stageName(l, data?.str("from")) ?: "?") + " to " + (stageName(l, data?.str("to")) ?: "?")
            "status" -> "Status changed from " + (data?.str("from")?.let(Words::pretty) ?: "none") + " to " + (data?.str("to")?.let(Words::pretty) ?: "none")
            "follow_up" -> "Follow-up planned" + (Ist.parse(data?.str("dueAt"))?.let { " for " + Ist.dateTime(it) } ?: "")
            "message" -> "Message"
            "assignment" -> "Assigned"
            else -> Words.pretty(type)
        }
        val r = LinearLayout(this)
        val rail = FrameLayout(this)
        if (!last) rail.addView(View(this).apply { setBackgroundColor(Ui.line) }, FrameLayout.LayoutParams(dp(2), -1, Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(32) })
        val pic = when (type) { "call" -> R.drawable.ic_call; "remark" -> R.drawable.ic_edit_note; "stage", "status" -> R.drawable.ic_flag; "follow_up" -> R.drawable.ic_event; "message" -> R.drawable.ic_chat; "assignment" -> R.drawable.ic_person_add; else -> R.drawable.ic_history }
        rail.addView(icon(pic, Ui.brand).apply { background = round(Ui.soft, 16); setPadding(dp(7), dp(7), dp(7), dp(7)) }, FrameLayout.LayoutParams(dp(32), dp(32)))
        r.addView(rail, LinearLayout.LayoutParams(dp(32), -1))
        val t = vertical().apply { setPadding(dp(12), dp(4), 0, dp(if (last) 0 else 18)) }
        t.addView(label(title, 15f, Ui.ink, true))
        a.str("remark")?.let { t.addView(gap(label(it, 15f, Ui.ink).apply { setLineSpacing(0f, 1.1f) }, 2)) }
        t.addView(gap(label((a.str("user") ?: "UBOS") + (Ist.parse(a.str("at"))?.let { " · " + Ist.near(it, now) } ?: ""), 13f, Ui.muted), 2))
        r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        return r
    }

    // ── Actions ──

    private fun call(number: String) {
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(Manifest.permission.CALL_PHONE), 1); return }
        val store = Store(this)
        store.dialNumber = Phones.key(number); store.dialLead = id
        try { startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number"))) } catch (_: Exception) { toast("This phone cannot make calls.") }
    }

    private fun addRemark() {
        val s = Sheet(this, "Add a remark").padded()
        val note = Field(this, "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES, "What did the customer say?")
        s.box.addView(note)
        lateinit var save: Btn
        save = primary("Save remark") {
            if (note.value.isEmpty()) { note.error("Write a remark first."); return@primary }
            // The sheet stays open until UBOS has the remark, so nothing typed is lost without a connection.
            val text = note.value
            work(save, { Crm(this).note(id, text) }, { note.error(it) }) { s.dismiss(); toast("Remark saved"); load() }
        }
        s.box.addView(gap(save, 16))
        s.open()
        note.edit.postDelayed({ note.focus() }, 250)
    }

    private fun changeStage(l: JSONObject, m: Meta) {
        val stages = stages(l)
        pick("Move to stage", stages.map { it.optString("name") + (if (it.optBoolean("isWon")) " (won)" else if (it.optBoolean("isLost")) " (lost)" else "") }, stages.indexOfFirst { it.optString("id") == l.str("stageId") }) { i ->
            val st = stages[i]
            if (st.optString("id") == l.str("stageId")) return@pick
            if (st.optBoolean("isLost")) {
                val reasons = m.options(l.optJSONObject("workspace")?.optString("id"), "lost_reason")
                if (reasons.isNotEmpty()) { pick("Why was it lost?", reasons.map { it.optString("label") }) { j -> moveTo(st, reasons[j].optString("value")) }; return@pick }
            }
            moveTo(st, null)
        }
    }

    private fun moveTo(stage: JSONObject, lostReason: String?): Unit = work({ Crm(this).stage(id, stage.getString("id"), lostReason) }) { toast("Moved to " + stage.optString("name")); load() }

    private fun planFollowUp() = pickFollowUp { at -> work({ Crm(this).followUp(id, at, null) }) { toast("Follow-up planned for " + Ist.dateTime(at)); load() } }

    /** Opens WhatsApp or the SMS app with a filled template, and puts the message on the lead's journey. */
    private fun message(l: JSONObject, channel: String, number: String) {
        val m = Meta(Store(this).loadSync())
        val tpls = m.templates(channel)
        val fields = HashMap<String, String?>()
        l.optJSONObject("customFields")?.let { cf -> for (k in cf.keys()) fields[k] = cf.opt(k)?.takeIf { it != JSONObject.NULL }?.toString() }
        val values = mapOf("name" to l.str("name"), "mobile" to number, "city" to l.str("city"), "owner" to (l.optJSONObject("owner")?.str("name") ?: Store(this).userName))
        fun send(text: String, template: String?) {
            val intent = if (channel == "whatsapp") Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + Templates.waNumber(number) + "?text=" + Uri.encode(text)))
            else Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$number")).putExtra("sms_body", text)
            try { startActivity(intent) } catch (_: Exception) { toast(if (channel == "whatsapp") "WhatsApp is not installed." else "No SMS app found."); return }
            if (text.isNotBlank()) work({ Crm(this).message(id, channel, text, template) }, { }) { }
        }
        if (tpls.isEmpty()) { send("", null); return }
        val texts = tpls.map { Templates.fill(it.optString("body"), it.optJSONArray("variables").strings(), values, fields) }
        pick(if (channel == "whatsapp") "WhatsApp message" else "SMS", tpls.map { it.optString("name") } + "Blank message", subs = texts) { i ->
            if (i == tpls.size) send("", null) else send(texts[i], tpls[i].optString("name"))
        }
    }
}
