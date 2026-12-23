package app.ubos.mobile

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.ubos.mobile.Ui.dp
import app.ubos.mobile.Ui.gap
import app.ubos.mobile.Ui.icon
import app.ubos.mobile.Ui.label
import app.ubos.mobile.Ui.oneLine
import app.ubos.mobile.Ui.outline
import app.ubos.mobile.Ui.pressable
import app.ubos.mobile.Ui.primary
import app.ubos.mobile.Ui.round
import app.ubos.mobile.Ui.row
import app.ubos.mobile.Ui.vertical

/** A text box with its name above it, an optional fixed start (+91) and room for an error below it. */
class Field(ctx: Context, name: String, type: Int = InputType.TYPE_CLASS_TEXT, hint: String = "", prefix: String? = null, text: String = "") : LinearLayout(ctx) {
    val edit = EditText(ctx)
    private val box: LinearLayout
    private val error: TextView

    init {
        orientation = VERTICAL
        if (name.isNotEmpty()) addView(ctx.label(name, 13f, Ui.muted, true).apply { setPadding(ctx.dp(2), 0, 0, ctx.dp(6)) })
        box = ctx.row().apply { minimumHeight = ctx.dp(52); setPadding(ctx.dp(14), 0, ctx.dp(14), 0); setOnClickListener { focus() } }
        if (prefix != null) box.addView(ctx.label(prefix, 16f, Ui.ink, true).apply { setPadding(0, 0, ctx.dp(10), 0) })
        edit.apply {
            this.hint = hint; contentDescription = name.ifEmpty { hint }; inputType = type; background = null; setPadding(0, ctx.dp(12), 0, ctx.dp(12))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f); setTextColor(Ui.ink); setHintTextColor(Ui.faint); setText(text)
            if (type and InputType.TYPE_TEXT_FLAG_MULTI_LINE != 0) { minLines = 3; gravity = Gravity.TOP }
        }
        box.addView(edit, LayoutParams(0, -2, 1f))
        addView(box)
        error = ctx.label("", 13f, Ui.bad).apply { visibility = GONE; setPadding(ctx.dp(2), ctx.dp(6), 0, 0) }
        addView(error)
        // The whole box is outlined, so it follows the focus of the text inside it.
        edit.setOnFocusChangeListener { _, has -> paint(); if (!has) left?.invoke() }
        edit.changed { if (error.visibility == VISIBLE) error(null) }
        paint()
    }

    /** Called when the person moves on to another box. */
    var left: (() -> Unit)? = null
    var value: String get() = edit.text.toString().trim(); set(v) = edit.setText(v)

    private fun paint() { box.background = with(Ui) { context.round(Color.WHITE, 12, if (error.visibility == VISIBLE) bad else if (edit.hasFocus()) brand else fieldLine, if (edit.hasFocus()) 2 else 1) } }

    /** Shows what is wrong right below the box, or clears it. */
    fun error(s: String?) { error.text = s ?: ""; error.visibility = if (s == null) GONE else VISIBLE; paint() }
    fun focus() { edit.requestFocus(); edit.setSelection(edit.text.length); context.getSystemService(InputMethodManager::class.java).showSoftInput(edit, 0) }
    fun leading(res: Int) = box.addView(context.icon(res, Ui.muted), 0, LayoutParams(context.dp(20), context.dp(20)).apply { rightMargin = context.dp(10) })
    fun trailing(v: View, width: Int = 48) { box.setPadding(box.paddingLeft, 0, context.dp(4), 0); box.addView(v, LayoutParams(context.dp(width), context.dp(48))) }
}

/** A box that opens a list to choose from; it looks like a text box, with an arrow. */
class Select(ctx: Context, name: String, value: String?, placeholder: String = "Choose", icon: Int = R.drawable.ic_expand_more, click: () -> Unit) : LinearLayout(ctx) {
    private val text = ctx.label(value ?: placeholder, 16f, if (value == null) Ui.faint else Ui.ink).oneLine()
    private val error = ctx.label("", 13f, Ui.bad).apply { visibility = GONE; setPadding(ctx.dp(2), ctx.dp(6), 0, 0) }

    init {
        orientation = VERTICAL
        if (name.isNotEmpty()) addView(ctx.label(name, 13f, Ui.muted, true).apply { setPadding(ctx.dp(2), 0, 0, ctx.dp(6)) })
        addView(ctx.row().apply {
            background = ctx.pressable(Color.WHITE, 12, Ui.fieldLine); minimumHeight = ctx.dp(52); setPadding(ctx.dp(14), 0, ctx.dp(10), 0)
            contentDescription = "$name: ${value ?: placeholder}"
            addView(text, LayoutParams(0, -2, 1f)); addView(ctx.icon(icon, Ui.muted), LayoutParams(ctx.dp(22), ctx.dp(22)))
            setOnClickListener { click() }
        })
        addView(error)
    }

    fun set(v: String) { text.text = v; text.setTextColor(Ui.ink) }
    fun error(s: String?) { error.text = s ?: ""; error.visibility = if (s == null) GONE else VISIBLE }
}

fun EditText.changed(then: (String) -> Unit) = addTextChangedListener(object : TextWatcher {
    override fun afterTextChanged(s: Editable?) = then(s.toString())
    override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
    override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
})

/** A panel from the bottom of the screen, in thumb's reach. It scrolls when it is tall and stays above the keyboard. */
class Sheet(private val a: Activity, title: String, text: String? = null) : Dialog(a, R.style.Sheet) {
    val box: LinearLayout = a.vertical()
    private val panel = a.vertical()

    init {
        panel.background = android.graphics.drawable.GradientDrawable().apply { setColor(Color.WHITE); val r = a.dp(24).toFloat(); cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f) }
        panel.isClickable = true // a tap on the panel must not close it
        panel.addView(View(a).apply { background = a.round(Ui.fieldLine, 2) }, LinearLayout.LayoutParams(a.dp(36), a.dp(4)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = a.dp(10) })
        panel.addView(a.label(title, 19f, Ui.ink, true).apply { setPadding(a.dp(20), a.dp(14), a.dp(20), a.dp(if (text == null) 10 else 4)) })
        if (text != null) panel.addView(a.label(text, 15f, Ui.muted).apply { setLineSpacing(0f, 1.15f); setPadding(a.dp(20), 0, a.dp(20), a.dp(12)) })
        // The list takes the height it needs, and shrinks and scrolls when there is less room.
        panel.addView(ScrollView(a).apply { addView(box); isVerticalScrollBarEnabled = false }, LinearLayout.LayoutParams(-1, -2, 1f))
    }

    fun padded() = apply { box.setPadding(a.dp(20), a.dp(4), a.dp(20), a.dp(16)) }

    fun open() = apply {
        val root = FrameLayout(a)
        root.setOnClickListener { dismiss() }
        root.addView(panel, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { topMargin = a.dp(56) })
        setContentView(root)
        val w = window
        if (w != null) {
            w.setLayout(-1, -1)
            // The app stays visible behind the status bar; without this Android paints that strip black.
            w.addFlags(android.view.WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
            @Suppress("DEPRECATION") run { w.statusBarColor = Color.TRANSPARENT; w.navigationBarColor = if (Build.VERSION.SDK_INT >= 30) Color.TRANSPARENT else Color.BLACK }
            if (Build.VERSION.SDK_INT >= 30) {
                @Suppress("DEPRECATION") w.setDecorFitsSystemWindows(false)
                root.setOnApplyWindowInsetsListener { v, i ->
                    val bars = i.getInsets(WindowInsets.Type.systemBars()); val keyboard = i.getInsets(WindowInsets.Type.ime()).bottom
                    v.setPadding(bars.left, bars.top, bars.right, if (keyboard > bars.bottom) keyboard else 0)
                    panel.setPadding(0, 0, 0, if (keyboard > bars.bottom) 0 else bars.bottom)
                    WindowInsets.CONSUMED
                }
            } else root.fitsSystemWindows = true
        }
        if (!a.isFinishing) show()
    }
}

/** Dialogs used all over the app. */
object Ask {
    private fun Activity.choice(text: String, sub: String?, on: Boolean, click: () -> Unit) = row().apply {
        background = pressable(if (on) Ui.soft else Color.WHITE, 0); minimumHeight = dp(54); setPadding(dp(20), dp(8), dp(20), dp(8)); setOnClickListener { click() }
        val t = vertical()
        t.addView(label(text, 16f, if (on) Ui.brand else Ui.ink, on)); if (sub != null) t.addView(label(sub, 13f, Ui.muted).apply { maxLines = 2 })
        addView(t, LinearLayout.LayoutParams(0, -2, 1f))
        if (on) addView(icon(R.drawable.ic_check, Ui.brand), LinearLayout.LayoutParams(dp(22), dp(22)))
    }

    /** Choose one item from a list; `selected` shows the present one. */
    fun Activity.pick(title: String, items: List<String>, selected: Int = -1, subs: List<String>? = null, done: (Int) -> Unit) {
        val s = Sheet(this, title)
        items.forEachIndexed { i, t -> s.box.addView(choice(t, subs?.getOrNull(i)?.ifEmpty { null }, i == selected) { s.dismiss(); done(i) }) }
        s.box.setPadding(0, 0, 0, dp(12))
        s.open()
    }

    fun Activity.pickMany(title: String, items: List<String>, chosen: Set<String>, done: (List<String>) -> Unit) {
        val s = Sheet(this, title)
        val on = LinkedHashSet(chosen)
        val list = vertical()
        fun paint() { list.removeAllViews(); for (t in items) list.addView(choice(t, null, t in on) { if (!on.add(t)) on.remove(t); paint() }) }
        paint()
        s.box.addView(list)
        s.box.addView(primary("Done") { s.dismiss(); done(items.filter { it in on }) }, Ui.lp().apply { setMargins(dp(20), dp(12), dp(20), dp(16)) })
        s.open()
    }

    fun Activity.confirm(title: String, text: String, yes: String, no: String = "Go back", danger: Boolean = false, done: () -> Unit) {
        val s = Sheet(this, title, text).padded()
        val r = row()
        r.addView(outline(no) { s.dismiss() }, LinearLayout.LayoutParams(0, -2, 1f))
        r.addView(Btn(this, yes, null, Color.WHITE, if (danger) Ui.bad else Ui.brand, null) { s.dismiss(); done() }, LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(10) })
        s.box.addView(gap(r, 8))
        s.open()
    }

    /** Date then time, in IST; returns the moment. */
    fun Activity.pickDateTime(done: (Long) -> Unit) {
        val c = java.util.Calendar.getInstance(Ist.zone)
        android.app.DatePickerDialog(this, { _, y, m, d -> android.app.TimePickerDialog(this, { _, h, min -> done(Ist.at(y, m, d, h, min)) }, 11, 0, false).show() },
            c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).apply { datePicker.minDate = System.currentTimeMillis() - 1000 }.show()
    }

    /** The usual moments to call back, so most follow-ups take one tap. */
    fun soon(now: Long): List<Pair<String, Long>> = listOf("In 1 hour" to now + 3_600_000L, "Today, 6 PM" to Ist.daysAhead(now, 0, 18), "Tomorrow, 11 AM" to Ist.daysAhead(now, 1, 11), "In 3 days" to Ist.daysAhead(now, 3, 11), "In a week" to Ist.daysAhead(now, 7, 11))
        .filter { it.second > now }

    fun Activity.pickFollowUp(done: (Long) -> Unit) {
        val choices = soon(System.currentTimeMillis())
        pick("When should you follow up?", choices.map { it.first } + "Pick date and time", subs = choices.map { Ist.dateTime(it.second) }) { i -> if (i < choices.size) done(choices[i].second) else pickDateTime(done) }
    }
}
