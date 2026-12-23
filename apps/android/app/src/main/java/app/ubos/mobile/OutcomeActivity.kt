package app.ubos.mobile

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.widget.LinearLayout
import android.window.OnBackInvokedDispatcher
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ask.pickDateTime
import app.ubos.mobile.Ui.bottomBar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.chip
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.vertical
import org.json.JSONObject
import kotlin.concurrent.thread

/** Shown after a call with a lead: the outcome, a remark and the next follow-up. */
class OutcomeActivity : Activity() {
    private var required = false
    private var saved = false
    private var picked: String? = null
    private var followUp: Long? = null
    private var newStage: JSONObject? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val queue = Queue(this)
        val store = Store(this)
        val call = intent.getStringExtra("id")?.let { queue.get(it) }
        if (call == null) { finish(); return }
        val sync = store.loadSync()
        val lead = Meta(sync).lead(call.leadId)
        required = sync?.optBoolean("dispositionRequired", false) ?: false
        val now = System.currentTimeMillis()
        val meta = Meta(sync)
        val box = column(16)
        val who = card().apply {
            val r = row()
            r.addView(callIcon(call.direction, call.answered))
            val t = vertical().apply { setPadding(dp(12), 0, 0, 0) }
            t.addView(label(lead?.optString("name") ?: call.number, 18f, Ui.ink, true).oneLine())
            t.addView(label((if (call.answered) "Talked for " + Words.duration(call.talkSec) else "Not answered") + " · " + Ist.near(call.startedAt, now), 14f, Ui.muted))
            r.addView(t, LinearLayout.LayoutParams(0, -2, 1f))
            addView(r)
        }
        box.addView(who)
        val options = if (lead == null) emptyList() else meta.dispositions(lead.optString("workspaceId"))
        if (!call.answered) picked = options.firstOrNull { it.optBoolean("isDefault") && !it.optBoolean("connected") }?.optString("value")
        val err = label("", 14f, Ui.bad, true).apply { visibility = android.view.View.GONE; setPadding(dp(2), 0, 0, dp(8)) }
        if (options.isNotEmpty()) {
            box.addView(section("What happened?"))
            box.addView(err)
            val grid = vertical()
            fun paint() {
                grid.removeAllViews()
                options.chunked(2).forEach { pair ->
                    val r = row()
                    pair.forEachIndexed { i, o ->
                        val value = o.optString("value")
                        r.addView(option(o.optString("label"), value == picked) { picked = value; err.visibility = android.view.View.GONE; paint() }, LinearLayout.LayoutParams(0, if (pair.size == 1) -2 else -1, 1f).apply { if (i > 0) leftMargin = dp(8) })
                    }
                    if (pair.size == 1) r.addView(android.view.View(this), LinearLayout.LayoutParams(0, 1, 1f).apply { leftMargin = dp(8) })
                    grid.addView(r, Ui.lp().apply { bottomMargin = dp(8) })
                }
            }
            paint()
            box.addView(grid)
        }

        box.addView(section("Next follow-up"))
        val choices = Ask.soon(now)
        val times = Flow(this, 8)
        fun paintTimes() {
            times.removeAllViews()
            times.addView(chip("None", followUp == null) { followUp = null; paintTimes() })
            for ((name, at) in choices) times.addView(chip(name, followUp == at) { followUp = at; paintTimes() })
            val own = followUp?.takeIf { f -> choices.none { it.second == f } }
            times.addView(chip(own?.let { Ist.near(it, now) } ?: "Pick a time", own != null, R.drawable.ic_event) { pickDateTime { followUp = it; paintTimes() } })
        }
        paintTimes()
        box.addView(times)

        box.addView(section("Notes"))
        val more = card()
        val remark = Field(this, "Remark", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES, "What did the customer say?")
        more.addView(remark)
        // Move the lead along the pipeline in the same step (optional).
        val stages = meta.stages(lead?.str("pipelineId"))
        if (lead != null && stages.isNotEmpty() && meta.me.optJSONArray("canUpdateIn").strings().contains(lead.optString("workspaceId"))) {
            lateinit var stageBox: Select
            stageBox = Select(this, "Stage", lead.str("stage")) {
                val open = stages.filter { !it.optBoolean("isLost") }
                pick("Move to stage", open.map { it.optString("name") }, open.indexOfFirst { it.optString("id") == (newStage ?: lead).let { s -> if (newStage != null) s.optString("id") else s.str("stageId") } }) { i -> newStage = open[i]; stageBox.set(open[i].optString("name")) }
            }
            more.addView(gap(stageBox, 16))
        }
        box.addView(more)
        sync?.optJSONArray("scripts").objects().firstOrNull { it.optString("workspaceId") == lead?.optString("workspaceId") }?.str("body")?.let { s ->
            box.addView(section("Script")); box.addView(card().apply { addView(label(s, 14f, Ui.ink)) })
        }

        val save = primary("Save") {
            if (required && picked == null && options.isNotEmpty()) { err.text = "Choose what happened."; err.visibility = android.view.View.VISIBLE; return@primary }
            queue.saveOutcome(call.externalId, picked, remark.value.ifEmpty { null }, followUp, System.currentTimeMillis())
            saved = true
            val st = newStage
            val leadId = call.leadId
            if (st != null && leadId != null && st.optString("id") != lead?.str("stageId")) {
                val app = applicationContext
                thread { try { Crm(app).stage(leadId, st.getString("id"), null); Sync(app).down() } catch (e: Exception) { runOnUiThread { android.widget.Toast.makeText(app, "Stage not changed: " + (e.message ?: "no connection"), android.widget.Toast.LENGTH_LONG).show() } } }
            }
            thread { try { Sync(this).flush() } catch (_: Exception) { SyncJob.soon(this) } }
            finish()
        }
        val skip = outline("Skip") { queue.skipOutcome(call.externalId); saved = true; finish() }
        val title = row().apply { setBackgroundColor(Color.WHITE); setPadding(dp(20), dp(14), dp(20), dp(14)); addView(label("How did the call go?", 19f, Ui.ink, true)) }
        show(title, scroll(box), if (required) bottomBar(save) else bottomBar(skip, save))
        holdBack()
    }

    private fun option(name: String, on: Boolean, click: () -> Unit) = label(name, 15f, if (on) Color.WHITE else Ui.ink, true).apply {
        gravity = Gravity.CENTER; minHeight = dp(50); setPadding(dp(10), dp(8), dp(10), dp(8)); isSelected = on
        background = if (on) pressable(Ui.brand, 12) else pressable(Color.WHITE, 12, Ui.fieldLine); setOnClickListener { click() }
    }

    /** Android 13 and later use this for the back gesture; it stays registered until the outcome is saved. */
    private fun holdBack() {
        if (required && Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { }
    }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 and older")
    override fun onBackPressed() { if (!required || saved) @Suppress("DEPRECATION") super.onBackPressed() }
}
