package app.ubos.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.input
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pick
import app.ubos.mobile.Ui.pickDateTime
import app.ubos.mobile.Ui.pill
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.work
import org.json.JSONObject

/** One lead: call, WhatsApp, SMS, stage, status, remarks, follow-ups, calls with recordings and the whole journey. */
class LeadActivity : Activity() {
    private lateinit var id: String
    private lateinit var box: LinearLayout
    private var lead: JSONObject? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        id = intent.getStringExtra("id") ?: run { finish(); return }
        box = column(16)
        show(ScrollView(this).apply { addView(box) })
        // Show what the last sync knows at once, then the full record from UBOS.
        Meta(Store(this).loadSync()).lead(id)?.let { skeleton(it) } ?: box.addView(label("Loading…", 14f, Ui.muted))
    }

    override fun onResume() { super.onResume(); load() }

    private fun load(): Unit = work({ Crm(this).lead(id) }, { msg -> if (lead == null) { box.removeAllViews(); box.addView(label(msg, 15f, Ui.bad)); box.addView(gap(outline("Try again") { load() }, 10)) } else toast(msg) }) { lead = it; render(it) }

    private fun skeleton(l: JSONObject) {
        box.removeAllViews()
        box.addView(label(l.optString("name"), 22f, Ui.ink, true))
        l.str("phoneDisplay")?.let { box.addView(label(it, 15f, Ui.muted)) }
        box.addView(gap(label("Loading…", 14f, Ui.muted), 12))
    }

    private fun stageName(l: JSONObject, sid: String?) = l.optJSONObject("pipeline")?.optJSONArray("stages").objects().firstOrNull { it.optString("id") == sid }?.optString("name")

    private fun render(l: JSONObject) {
        box.removeAllViews()
        val m = Meta(Store(this).loadSync())
        val ws = l.optJSONObject("workspace")?.optString("id")
        val canUpdate = l.optBoolean("canUpdate")
        box.addView(label(l.optString("name"), 22f, Ui.ink, true))
        val sub = listOfNotNull(l.str("mobile"), l.str("city"), l.optJSONObject("workspace")?.str("name")).joinToString(" · ")
        box.addView(label(sub, 14f, Ui.muted))
        val tags = row().apply { setPadding(0, dp(6), 0, 0) }
        stageName(l, l.str("stageId"))?.let { tags.addView(pill(it), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
        l.str("status")?.let { tags.addView(pill(it, Ui.warn, Ui.warnBg), LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(4) }) }
        if (l.optInt("score") > 0) tags.addView(pill("Score ${l.optInt("score")}", Ui.ok, Ui.okBg))
        box.addView(tags)

        // Actions
        val dial = l.str("dialNumber")
        // When a person's role hides numbers, the phone still dials, but WhatsApp and SMS would show the number.
        val masked = dial == null || Phones.key(l.str("mobile")) != Phones.key(dial)
        val acts = row().apply { setPadding(0, dp(14), 0, 0) }
        fun add(v: View, first: Boolean = false) = acts.addView(v, LinearLayout.LayoutParams(0, dp(48), 1f).apply { if (!first) leftMargin = dp(6) })
        add(primary("Call") { if (dial != null) call(dial) else toast("This lead has no mobile number.") }, true)
        add(outline("WhatsApp") {
            when { masked -> toast("Numbers are hidden for your role."); l.optBoolean("whatsappOptOut") -> toast("This customer asked not to get WhatsApp messages."); else -> message(l, "whatsapp", dial!!) }
        }.apply { setTextColor(Ui.wa) })
        add(outline("SMS") {
            when { masked -> toast("Numbers are hidden for your role."); l.optBoolean("smsOptOut") -> toast("This customer asked not to get SMS."); else -> message(l, "sms", dial!!) }
        })
        box.addView(acts)

        // Stage and status
        if (canUpdate) {
            box.addView(section("STAGE AND STATUS"))
            val r = row()
            r.addView(outline("Stage: " + (stageName(l, l.str("stageId")) ?: "?") + " ▾") { changeStage(l, m) }, LinearLayout.LayoutParams(0, -2, 1f))
            val statuses = m.options(ws, "lead_status")
            if (statuses.isNotEmpty()) r.addView(outline("Status: " + (statuses.firstOrNull { it.optString("value") == l.str("status") }?.optString("label") ?: l.str("status") ?: "None") + " ▾") {
                pick("Lead status", statuses.map { it.optString("label") } + "None") { i ->
                    val v = statuses.getOrNull(i)?.optString("value")
                    work({ Crm(this).status(id, v) }) { toast("Status saved"); load() }
                }
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(6) })
            box.addView(r)
        }

        // Follow-ups
        box.addView(section("FOLLOW-UPS"))
        val open = l.optJSONArray("followUps").objects().filter { it.str("doneAt") == null }
        if (open.isEmpty()) box.addView(label("No follow-up planned.", 14f, Ui.muted))
        for (f in open) {
            val due = Ist.parse(f.str("dueAt")) ?: 0L
            val c = card()
            val r = row()
            val t = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            t.addView(label(Ist.dateTime(due), 15f, if (due < System.currentTimeMillis()) Ui.bad else Ui.brand, true))
            f.str("note")?.let { t.addView(label(it, 13f, Ui.muted)) }
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            if (canUpdate) r.addView(outline("Done") { work({ Crm(this).followUpDone(f.getString("id"), "Done") }) { toast("Follow-up done"); load() } }, LinearLayout.LayoutParams(dp(76), dp(42)))
            c.addView(r)
            box.addView(c, Ui.lp().apply { bottomMargin = dp(6) })
        }
        if (canUpdate) box.addView(gap(outline("Plan a follow-up") { planFollowUp() }, 4))

        // Remark
        if (canUpdate) {
            box.addView(section("ADD A REMARK"))
            val note = input("What did the customer say?", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES)
            box.addView(note)
            box.addView(gap(outline("Save remark") {
                val t = note.text.toString().trim()
                if (t.isEmpty()) { toast("Write a remark first."); return@outline }
                work({ Crm(this).note(id, t) }) { toast("Remark saved"); load() }
            }, 6))
        }

        // Details
        box.addView(section("DETAILS"))
        val d = card()
        fun line(k: String, v: String?) { if (!v.isNullOrBlank()) d.addView(row().apply { addView(label(k, 13f, Ui.muted), LinearLayout.LayoutParams(dp(110), -2)); addView(label(v, 14f, Ui.ink), LinearLayout.LayoutParams(0, -2, 1f)) }) }
        line("Customer ID", l.str("customerCode"))
        line("Email", l.str("email"))
        line("Source", l.str("source")?.replace('_', ' '))
        line("Owner", l.optJSONObject("owner")?.str("name"))
        line("Added", Ist.parse(l.str("createdAt"))?.let { Ist.dateTime(it) })
        line("Last call", l.str("lastDisposition")?.replace('_', ' '))
        val labels = m.fields(ws).associate { it.optString("key") to it.optString("label") }
        l.optJSONObject("customFields")?.let { cf -> for (k in cf.keys()) { val v = cf.opt(k); if (v != null && v != JSONObject.NULL) line(labels[k] ?: k, if (v is org.json.JSONArray) v.strings().joinToString(", ") else v.toString()) } }
        box.addView(d)

        // Calls
        val calls = l.optJSONArray("calls").objects()
        if (calls.isNotEmpty()) {
            box.addView(section("CALLS (${calls.size})"))
            for (c in calls.take(20)) {
                val at = Ist.parse(c.str("startedAt")) ?: 0L
                val rec = when (c.str("recording")) { "ready", "link" -> " · Recording saved"; "uploading" -> " · Recording uploading"; else -> "" }
                box.addView(label((if (c.optString("direction") == "outbound") "↗ " else "↙ ") + Ist.dateTime(at) + " · " + (if (c.optBoolean("answered")) Ui.duration(c.optInt("talkSec")) else "Not answered") + (c.str("disposition")?.let { " · " + it.replace('_', ' ') } ?: "") + rec, 13f, Ui.ink).apply { setPadding(0, dp(3), 0, dp(3)) })
            }
        }

        // Journey
        val acts2 = l.optJSONArray("activities").objects()
        box.addView(section("JOURNEY"))
        if (acts2.isEmpty()) box.addView(label("Nothing yet.", 14f, Ui.muted))
        for (a in acts2.take(60)) box.addView(journey(l, a), Ui.lp().apply { bottomMargin = dp(6) })
    }

    private fun journey(l: JSONObject, a: JSONObject): View {
        val data = a.optJSONObject("data")
        val title = when (a.optString("type")) {
            "call" -> "Call" + (a.str("disposition")?.let { " · " + it.replace('_', ' ') } ?: "") + (if ((a.optInt("durationSec")) > 0) " · " + Ui.duration(a.optInt("durationSec")) else "")
            "remark" -> "Remark"
            "stage" -> "Stage: " + (stageName(l, data?.str("from")) ?: "?") + " → " + (stageName(l, data?.str("to")) ?: "?")
            "status" -> "Status: " + (data?.str("from") ?: "none") + " → " + (data?.str("to") ?: "none")
            "follow_up" -> "Follow-up planned for " + (Ist.parse(data?.str("dueAt"))?.let { Ist.dateTime(it) } ?: "")
            "message" -> "Message"
            "assignment" -> "Assigned"
            else -> a.optString("type").replace('_', ' ').replaceFirstChar { it.uppercase() }
        }
        val c = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; background = round(Color.WHITE, 10, Ui.line); setPadding(dp(12), dp(8), dp(12), dp(8)) }
        c.addView(label(title, 14f, Ui.ink, true))
        a.str("remark")?.let { c.addView(label(it, 14f, Ui.ink)) }
        c.addView(label((a.str("user") ?: "UBOS") + " · " + (Ist.parse(a.str("at"))?.let { Ist.dateTime(it) } ?: ""), 12f, Ui.muted))
        return c
    }

    private fun call(number: String) {
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(Manifest.permission.CALL_PHONE), 1); return }
        val store = Store(this)
        store.dialNumber = Phones.key(number); store.dialLead = id
        startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$number")))
    }

    private fun changeStage(l: JSONObject, m: Meta) {
        val stages = l.optJSONObject("pipeline")?.optJSONArray("stages").objects()
        pick("Move to stage", stages.map { it.optString("name") + (if (it.optBoolean("isWon")) " (won)" else if (it.optBoolean("isLost")) " (lost)" else "") }) { i ->
            val st = stages[i]
            if (st.optBoolean("isLost")) {
                val reasons = m.options(l.optJSONObject("workspace")?.optString("id"), "lost_reason")
                if (reasons.isNotEmpty()) { pick("Why was it lost?", reasons.map { it.optString("label") }) { j -> moveTo(st, reasons[j].optString("value")) }; return@pick }
            }
            moveTo(st, null)
        }
    }

    private fun moveTo(stage: JSONObject, lostReason: String?): Unit = work({ Crm(this).stage(id, stage.getString("id"), lostReason) }) { toast("Moved to " + stage.optString("name")); load() }

    private fun planFollowUp() {
        val now = System.currentTimeMillis()
        val choices = listOf("In 1 hour" to now + 3_600_000L, "This evening, 6 PM" to Ist.daysAhead(now, 0, 18), "Tomorrow, 11 AM" to Ist.daysAhead(now, 1, 11), "In 3 days" to Ist.daysAhead(now, 3, 11), "Next week" to Ist.daysAhead(now, 7, 11))
            .filter { it.second > now }
        pick("Follow up", choices.map { it.first } + "Pick date and time") { i ->
            val save = { at: Long -> work({ Crm(this).followUp(id, at, null) }) { toast("Follow-up planned for " + Ist.dateTime(at)); load() } }
            if (i < choices.size) save(choices[i].second) else pickDateTime { save(it) }
        }
    }

    /** Opens WhatsApp or the SMS app with a filled template, and puts the message on the lead's journey. */
    private fun message(l: JSONObject, channel: String, number: String) {
        val m = Meta(Store(this).loadSync())
        val tpls = m.templates(channel)
        val fields = HashMap<String, String?>()
        l.optJSONObject("customFields")?.let { cf -> for (k in cf.keys()) fields[k] = cf.opt(k)?.takeIf { it != JSONObject.NULL }?.toString() }
        val values = mapOf("name" to l.str("name"), "mobile" to l.str("mobile"), "city" to l.str("city"), "owner" to l.optJSONObject("owner")?.str("name"))
        fun send(text: String, template: String?) {
            val intent = if (channel == "whatsapp") Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + Templates.waNumber(number) + "?text=" + Uri.encode(text)))
            else Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$number")).putExtra("sms_body", text)
            try { startActivity(intent) } catch (_: Exception) { toast(if (channel == "whatsapp") "WhatsApp is not installed." else "No SMS app found."); return }
            if (text.isNotBlank()) work({ Crm(this).message(id, channel, text, template) }, { }) { }
        }
        if (tpls.isEmpty()) { send("", null); return }
        pick(if (channel == "whatsapp") "WhatsApp message" else "SMS", tpls.map { it.optString("name") } + "Blank message") { i ->
            val t = tpls.getOrNull(i)
            if (t == null) send("", null) else send(Templates.fill(t.optString("body"), t.optJSONArray("variables").strings(), values, fields), t.optString("name"))
        }
    }
}

