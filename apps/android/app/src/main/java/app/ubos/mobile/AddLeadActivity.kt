package app.ubos.mobile

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import app.ubos.mobile.Ui.column
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.input
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pick
import app.ubos.mobile.Ui.pickDateTime
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.work
import org.json.JSONArray
import org.json.JSONObject

/** Add a lead from the phone: business line, contact details, source, status, custom fields, first remark and follow-up. */
class AddLeadActivity : Activity() {
    private val meta by lazy { Meta(Store(this).loadSync()) }
    private var workspaceId: String? = null
    private var source: String? = null
    private var status: String? = null
    private var followUp: Long? = null
    private val custom = HashMap<String, Any?>()
    private lateinit var name: EditText
    private lateinit var mobile: EditText
    private lateinit var email: EditText
    private lateinit var city: EditText
    private lateinit var remark: EditText
    private lateinit var box: LinearLayout

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val allowed = meta.me.optJSONArray("canCreateIn").strings()
        val spaces = meta.workspaces.filter { it.optString("id") in allowed }
        if (spaces.isEmpty()) { finish(); return }
        workspaceId = spaces.first().optString("id")
        name = input("Full name", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        mobile = input("Mobile number", InputType.TYPE_CLASS_PHONE).apply { setText(intent.getStringExtra("mobile") ?: "") }
        email = input("Email (optional)", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        city = input("City (optional)", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        remark = input("First remark (optional)", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES)
        box = column(16)
        show(ScrollView(this).apply { addView(box) })
        render()
    }

    private fun render() {
        box.removeAllViews()
        val allowed = meta.me.optJSONArray("canCreateIn").strings()
        val spaces = meta.workspaces.filter { it.optString("id") in allowed }
        box.addView(label("Add a lead", 22f, Ui.ink, true))
        if (spaces.size > 1) {
            box.addView(section("BUSINESS LINE"))
            box.addView(outline((spaces.firstOrNull { it.optString("id") == workspaceId }?.optString("name") ?: "Choose") + " ▾") {
                pick("Business line", spaces.map { it.optString("name") }) { i -> workspaceId = spaces[i].optString("id"); source = null; status = null; custom.clear(); render() }
            })
        }
        box.addView(section("CONTACT"))
        for (v in listOf(name, mobile, email, city)) { (v.parent as? LinearLayout)?.removeView(v); box.addView(v, Ui.lp().apply { bottomMargin = dp(8) }) }
        val sources = meta.options(workspaceId, "lead_source")
        if (sources.isNotEmpty()) box.addView(choice("Source", sources, source) { source = it })
        val statuses = meta.options(workspaceId, "lead_status")
        if (statuses.isNotEmpty()) box.addView(choice("Status", statuses, status) { status = it })
        val fields = meta.fields(workspaceId)
        if (fields.isNotEmpty()) box.addView(section("MORE DETAILS"))
        for (f in fields) box.addView(field(f), Ui.lp().apply { bottomMargin = dp(8) })
        box.addView(section("NEXT STEP"))
        (remark.parent as? LinearLayout)?.removeView(remark)
        box.addView(remark)
        box.addView(gap(outline(followUp?.let { "Follow-up: " + Ist.dateTime(it) } ?: "Plan a follow-up (optional)") { pickDateTime { followUp = it; render() } }, 8))
        val err = label("", 14f, Ui.bad)
        box.addView(gap(err, 10))
        lateinit var save: android.widget.Button
        save = primary("Save lead") {
            val n = name.text.toString().trim()
            if (n.length < 2) { err.text = "Enter the name."; return@primary }
            val missing = fields.filter { it.optBoolean("required") && blank(custom[it.optString("key")]) }
            if (missing.isNotEmpty()) { err.text = "Fill " + missing.joinToString(", ") { it.optString("label") } + "."; return@primary }
            val body = JSONObject().put("workspaceId", workspaceId).put("name", n).put("mobile", mobile.text.toString().trim()).put("email", email.text.toString().trim())
            city.text.toString().trim().takeIf { it.isNotEmpty() }?.let { body.put("city", it) }
            source?.let { body.put("source", it) }
            status?.let { body.put("status", it) }
            remark.text.toString().trim().takeIf { it.isNotEmpty() }?.let { body.put("remark", it) }
            followUp?.let { body.put("followUpAt", Ist.iso(it)) }
            if (custom.isNotEmpty()) body.put("customFields", JSONObject().apply { custom.forEach { (k, v) -> if (!blank(v)) put(k, if (v is List<*>) JSONArray(v) else v) } })
            save.isEnabled = false; save.text = "Saving…"
            work({ Crm(this).create(body) }, { msg -> err.text = msg; save.isEnabled = true; save.text = "Save lead" }) { r ->
                toast(if (r.optBoolean("existingCustomer")) "Saved. This customer was already in UBOS, so the lead is linked to them." else "Lead saved")
                kotlin.concurrent.thread { runCatching { Sync(this).down() } }
                startActivity(Intent(this, LeadActivity::class.java).putExtra("id", r.getString("id")))
                finish()
            }
        }
        box.addView(save)
    }

    private fun blank(v: Any?) = v == null || (v is String && v.isBlank()) || (v is List<*> && v.isEmpty())

    private fun choice(title: String, opts: List<JSONObject>, current: String?, set: (String?) -> Unit): View {
        val v = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        v.addView(gap(outline("$title: " + (opts.firstOrNull { it.optString("value") == current }?.optString("label") ?: "Choose") + " ▾") {
            pick(title, opts.map { it.optString("label") }) { i -> set(opts[i].optString("value")); render() }
        }, 4))
        return v
    }

    /** One custom field, drawn by its type. */
    private fun field(f: JSONObject): View {
        val key = f.optString("key")
        val title = f.optString("label") + if (f.optBoolean("required")) " *" else ""
        val opts = f.optJSONArray("options").strings()
        return when (f.optString("type")) {
            "dropdown" -> outline("$title: " + ((custom[key] as? String) ?: "Choose") + " ▾") { pick(f.optString("label"), opts) { i -> custom[key] = opts[i]; render() } }
            "multiselect" -> outline("$title: " + (((custom[key] as? List<*>)?.joinToString(", ")).takeUnless { it.isNullOrEmpty() } ?: "Choose") + " ▾") {
                val chosen = BooleanArray(opts.size) { (custom[key] as? List<*>)?.contains(opts[it]) == true }
                android.app.AlertDialog.Builder(this).setTitle(f.optString("label")).setMultiChoiceItems(opts.toTypedArray(), chosen) { _, i, on -> chosen[i] = on }
                    .setPositiveButton("OK") { _, _ -> custom[key] = opts.filterIndexed { i, _ -> chosen[i] }; render() }.setNegativeButton("Cancel", null).show()
            }
            "checkbox" -> CheckBox(this).apply { text = title; isChecked = custom[key] == true; setOnCheckedChangeListener { _, on -> custom[key] = on } }
            "date" -> outline("$title: " + ((custom[key] as? String) ?: "Choose") + " ▾") {
                val c = java.util.Calendar.getInstance(Ist.zone)
                android.app.DatePickerDialog(this, { _, y, m, d -> custom[key] = "%04d-%02d-%02d".format(y, m + 1, d); render() }, c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).show()
            }
            else -> {
                val type = when (f.optString("type")) {
                    "number", "currency" -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
                    "phone" -> InputType.TYPE_CLASS_PHONE
                    "email" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    "url" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                    "textarea" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
                    else -> InputType.TYPE_CLASS_TEXT
                }
                input(title, type).apply {
                    setText((custom[key] as? String) ?: "")
                    addTextChangedListener(object : android.text.TextWatcher {
                        override fun afterTextChanged(s: android.text.Editable?) { custom[key] = s.toString() }
                        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}; override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                    })
                }
            }
        }
    }
}

