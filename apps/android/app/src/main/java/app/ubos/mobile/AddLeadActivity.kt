package app.ubos.mobile

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.window.OnBackInvokedDispatcher
import app.ubos.mobile.Ask.confirm
import app.ubos.mobile.Ask.pick
import app.ubos.mobile.Ask.pickFollowUp
import app.ubos.mobile.Ask.pickMany
import app.ubos.mobile.Ui.bottomBar
import app.ubos.mobile.Ui.card
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.scroll
import app.ubos.mobile.Ui.section
import app.ubos.mobile.Ui.show
import app.ubos.mobile.Ui.toast
import app.ubos.mobile.Ui.topBar
import app.ubos.mobile.Ui.vertical
import app.ubos.mobile.Ui.work
import org.json.JSONArray
import org.json.JSONObject

/** Add a lead from the phone: contact details, business line, source, status, custom fields, first remark and follow-up. */
class AddLeadActivity : Activity() {
    private val meta by lazy { Meta(Store(this).loadSync()) }
    private lateinit var spaces: List<JSONObject>
    private var workspaceId: String? = null
    private var source: String? = null
    private var status: String? = null
    private var followUp: Long? = null
    private val custom = HashMap<String, Any?>()
    private val customViews = HashMap<String, View>()
    private lateinit var name: Field
    private lateinit var mobile: Field
    private lateinit var email: Field
    private lateinit var city: Field
    private lateinit var remark: Field
    private lateinit var lineBox: LinearLayout
    private lateinit var scroller: ScrollView
    private lateinit var save: Btn

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val allowed = meta.me.optJSONArray("canCreateIn").strings()
        spaces = meta.workspaces.filter { it.optString("id") in allowed }
        if (spaces.isEmpty()) { finish(); return }
        workspaceId = spaces.first().optString("id")
        name = Field(this, "Full name *", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        mobile = Field(this, "Mobile number", InputType.TYPE_CLASS_PHONE, text = intent.getStringExtra("mobile") ?: "")
        email = Field(this, "Email", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        city = Field(this, "City", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        remark = Field(this, "First remark", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES, "What does the customer need?")
        lineBox = vertical()

        val box = vertical().apply { setPadding(dp(16), 0, dp(16), dp(24)) }
        box.addView(section("Contact"))
        box.addView(group(name, mobile, email, city))
        box.addView(lineBox)
        box.addView(section("Next step"))
        lateinit var plan: Select
        plan = Select(this, "Follow-up", null, "Not planned", R.drawable.ic_event) { pickFollowUp { followUp = it; plan.set(Ist.near(it, System.currentTimeMillis())) } }
        box.addView(group(remark, plan))
        drawLine()
        scroller = scroll(box)
        save = primary("Save lead") { submit() }
        show(topBar("Add a lead") { leave() }, scroller, bottomBar(save))
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { leave() }
    }

    /** What was typed is not thrown away by an accidental back. */
    private fun leave() {
        if (listOf(name, email, city, remark).all { it.value.isEmpty() } && mobile.value == (intent.getStringExtra("mobile") ?: "")) finish()
        else confirm("Leave without saving?", "The details you typed will be lost.", "Leave", "Keep editing", danger = true) { finish() }
    }

    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 and older")
    override fun onBackPressed() = leave()

    private fun group(vararg views: View) = card().apply { views.forEachIndexed { i, v -> addView(v, Ui.lp().apply { if (i > 0) topMargin = dp(16) }) } }

    /** The part that depends on the business line: source, status and its own fields. */
    private fun drawLine() {
        lineBox.removeAllViews(); customViews.clear()
        val views = ArrayList<View>()
        if (spaces.size > 1) {
            val at = spaces.indexOfFirst { it.optString("id") == workspaceId }
            views += Select(this, "Business line", spaces.getOrNull(at)?.optString("name")) { pick("Business line", spaces.map { it.optString("name") }, at) { i -> if (i != at) { workspaceId = spaces[i].optString("id"); source = null; status = null; custom.clear(); drawLine() } } }
        }
        val sources = meta.options(workspaceId, "lead_source")
        if (sources.isNotEmpty()) views += choice("Source", sources, { source }) { source = it }
        val statuses = meta.options(workspaceId, "lead_status")
        if (statuses.isNotEmpty()) views += choice("Status", statuses, { status }) { status = it }
        if (views.isNotEmpty()) { lineBox.addView(section("Lead")); lineBox.addView(group(*views.toTypedArray())) }
        val fields = meta.fields(workspaceId)
        if (fields.isNotEmpty()) { lineBox.addView(section("More details")); lineBox.addView(group(*fields.map { f -> field(f).also { customViews[f.optString("key")] = it } }.toTypedArray())) }
    }

    private fun choice(title: String, opts: List<JSONObject>, now: () -> String?, set: (String?) -> Unit): View {
        lateinit var v: Select
        v = Select(this, title, null) { pick(title, opts.map { it.optString("label") }, opts.indexOfFirst { it.optString("value") == now() }) { i -> set(opts[i].optString("value")); v.set(opts[i].optString("label")) } }
        return v
    }

    private fun submit() {
        var wrong: View? = null
        fun bad(v: View, s: String) { if (v is Field) v.error(s) else if (v is Select) v.error(s) else toast(s); if (wrong == null) wrong = v }
        if (name.value.length < 2) bad(name, "Enter the name.")
        if (mobile.value.isNotEmpty() && mobile.value.count { it.isDigit() } < 10) bad(mobile, "Enter all 10 digits.")
        if (email.value.isNotEmpty() && !android.util.Patterns.EMAIL_ADDRESS.matcher(email.value).matches()) bad(email, "Check the email address.")
        for (f in meta.fields(workspaceId)) if (f.optBoolean("required") && blank(custom[f.optString("key")])) customViews[f.optString("key")]?.let { bad(it, "Fill in ${f.optString("label")}.") }
        wrong?.let { v -> val r = android.graphics.Rect(); v.getDrawingRect(r); scroller.offsetDescendantRectToMyCoords(v, r); scroller.smoothScrollTo(0, maxOf(0, r.top - dp(24))); return }

        val body = JSONObject().put("workspaceId", workspaceId).put("name", name.value).put("mobile", mobile.value).put("email", email.value)
        if (city.value.isNotEmpty()) body.put("city", city.value)
        source?.let { body.put("source", it) }
        status?.let { body.put("status", it) }
        if (remark.value.isNotEmpty()) body.put("remark", remark.value)
        followUp?.let { body.put("followUpAt", Ist.iso(it)) }
        if (custom.isNotEmpty()) body.put("customFields", JSONObject().apply { custom.forEach { (k, v) -> if (!blank(v)) put(k, if (v is List<*>) JSONArray(v) else v) } })
        work(save, { Crm(this).create(body) }) { r ->
            toast(if (r.optBoolean("existingCustomer")) "Saved. This customer was already in UBOS, so the lead is linked to them." else "Lead saved")
            kotlin.concurrent.thread { runCatching { Sync(applicationContext).down() } }
            startActivity(Intent(this, LeadActivity::class.java).putExtra("id", r.getString("id")))
            finish()
        }
    }

    private fun blank(v: Any?) = v == null || (v is String && v.isBlank()) || (v is List<*> && v.isEmpty())

    /** One custom field, drawn by its type. */
    private fun field(f: JSONObject): View {
        val key = f.optString("key")
        val label = f.optString("label")
        val title = label + if (f.optBoolean("required")) " *" else ""
        val opts = f.optJSONArray("options").strings()
        lateinit var v: Select
        fun set(value: Any, text: String) { custom[key] = value; v.error(null); v.set(text) }
        return when (f.optString("type")) {
            "dropdown" -> Select(this, title, null) { pick(label, opts, opts.indexOf(custom[key])) { i -> set(opts[i], opts[i]) } }.also { v = it }
            "multiselect" -> Select(this, title, null) { pickMany(label, opts, (custom[key] as? List<*>)?.map { it.toString() }?.toSet() ?: emptySet()) { set(it, it.joinToString(", ").ifEmpty { "None" }) } }.also { v = it }
            "checkbox" -> CheckBox(this).apply { text = title; textSize = 16f; setTextColor(Ui.ink); minHeight = dp(48); setPadding(dp(8), 0, 0, 0); setOnCheckedChangeListener { _, on -> custom[key] = on } }
            "date" -> Select(this, title, null, icon = R.drawable.ic_event) {
                val c = java.util.Calendar.getInstance(Ist.zone)
                android.app.DatePickerDialog(this, { _, y, m, d -> "%04d-%02d-%02d".format(java.util.Locale.US, y, m + 1, d).let { iso -> set(iso, "%d %s %d".format(d, java.text.DateFormatSymbols(java.util.Locale.ENGLISH).shortMonths[m], y)) } }, c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).show()
            }.also { v = it }
            else -> {
                val type = when (f.optString("type")) {
                    "number", "currency" -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
                    "phone" -> InputType.TYPE_CLASS_PHONE
                    "email" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    "url" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                    "textarea" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
                    else -> InputType.TYPE_CLASS_TEXT
                }
                Field(this, title, type, prefix = if (f.optString("type") == "currency") "₹" else null).apply { edit.changed { custom[key] = it } }
            }
        }
    }
}
