package app.ubos.mobile

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** Small helpers so screens share one look, matching the web app. */
object Ui {
    val brand = Color.parseColor("#4A2BC2")
    val ink = Color.parseColor("#1B1830")
    val muted = Color.parseColor("#6D6985")
    val line = Color.parseColor("#E4E1EE")
    val bg = Color.parseColor("#F5F4FA")
    val soft = Color.parseColor("#F2EFFD")
    val bad = Color.parseColor("#BB3226")
    val okBg = Color.parseColor("#E0F5E8")
    val ok = Color.parseColor("#17854A")

    fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    fun Context.round(fill: Int, radius: Int = 12, stroke: Int? = null) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat(); if (stroke != null) setStroke(dp(1), stroke)
    }

    fun Context.label(s: String, size: Float = 15f, color: Int = ink, bold: Boolean = false) = TextView(this).apply {
        text = s; setTextSize(TypedValue.COMPLEX_UNIT_SP, size); setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    fun Context.primary(s: String, click: () -> Unit) = Button(this).apply {
        text = s; isAllCaps = false; setTextColor(Color.WHITE); background = round(brand, 10); stateListAnimator = null; minHeight = dp(48); setOnClickListener { click() }
    }

    fun Context.outline(s: String, click: () -> Unit) = Button(this).apply {
        text = s; isAllCaps = false; setTextColor(brand); background = round(Color.WHITE, 10, Color.parseColor("#CFC6F2")); stateListAnimator = null; minHeight = dp(44); setOnClickListener { click() }
    }

    fun Context.input(hint: String, type: Int = InputType.TYPE_CLASS_TEXT) = EditText(this).apply {
        this.hint = hint; contentDescription = hint; inputType = type; setTextColor(ink); setHintTextColor(muted); background = round(Color.WHITE, 10, Color.parseColor("#D6D2E4")); setPadding(dp(12), dp(10), dp(12), dp(10)); minHeight = dp(48)
    }

    val warnBg = Color.parseColor("#FFF4E0")
    val warn = Color.parseColor("#9A5B00")
    val wa = Color.parseColor("#1F9D55")

    /** A white card with a thin border, the building block of every list. */
    fun Context.card(pad: Int = 14) = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; background = round(Color.WHITE, 12, line); setPadding(dp(pad), dp(pad - 2), dp(pad), dp(pad - 2)) }

    /** A small rounded tag (stage, status, outcome). */
    fun Context.pill(s: String, fg: Int = brand, fill: Int = soft) = label(s, 12f, fg, true).apply { background = round(fill, 20); setPadding(dp(8), dp(3), dp(8), dp(3)) }

    /** A selectable chip; `on` paints it filled. */
    fun Context.chip(s: String, on: Boolean, click: () -> Unit) = label(s, 13f, if (on) Color.WHITE else ink, true).apply {
        gravity = Gravity.CENTER; background = round(if (on) brand else Color.WHITE, 18, if (on) null else line); setPadding(dp(12), dp(7), dp(12), dp(7)); setOnClickListener { click() }
    }

    /** A big number with a caption, for the dashboard. */
    fun Context.stat(value: String, caption: String, color: Int = ink) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; background = round(Color.WHITE, 12, line); setPadding(dp(12), dp(10), dp(12), dp(10))
        addView(label(value, 22f, color, true)); addView(label(caption, 12f, muted))
    }

    fun Context.section(s: String) = label(s, 13f, muted, true).apply { setPadding(0, dp(14), 0, dp(6)) }

    fun Context.toast(s: String) = android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_SHORT).show()

    /** Choose one item from a list. */
    fun Activity.pick(title: String, items: List<String>, done: (Int) -> Unit) {
        android.app.AlertDialog.Builder(this).setTitle(title).setItems(items.toTypedArray()) { _, i -> done(i) }.setNegativeButton("Cancel", null).show()
    }

    /** Date then time, in IST; returns the moment. */
    fun Activity.pickDateTime(done: (Long) -> Unit) {
        val c = java.util.Calendar.getInstance(Ist.zone)
        android.app.DatePickerDialog(this, { _, y, m, d -> android.app.TimePickerDialog(this, { _, h, min -> done(Ist.at(y, m, d, h, min)) }, 11, 0, false).show() },
            c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).apply { datePicker.minDate = System.currentTimeMillis() - 1000 }.show()
    }

    /** Runs network work off the main thread and comes back with the result or the error message. */
    fun <T> Activity.work(job: () -> T, fail: (String) -> Unit = { toast(it) }, ok: (T) -> Unit) {
        kotlin.concurrent.thread {
            val r = try { Result.success(job()) } catch (e: Exception) { Result.failure(e) }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                r.fold(ok) { e -> fail(if (e is ApiError) e.message ?: "Something went wrong" else "No connection. Try again when you are online.") }
            }
        }
    }

    fun duration(sec: Int): String = if (sec >= 3600) "${sec / 3600}h ${sec % 3600 / 60}m" else if (sec >= 60) "${sec / 60}m ${sec % 60}s" else "${sec}s"

    fun lp(w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT) = LinearLayout.LayoutParams(w, h)
    fun Context.gap(view: View, top: Int): View { view.layoutParams = (view.layoutParams as? LinearLayout.LayoutParams ?: lp()).apply { topMargin = dp(top) }; return view }

    fun Context.column(pad: Int = 16) = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(pad), dp(pad), dp(pad), dp(pad)) }
    fun Context.row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }

    /** Android draws apps under the status and navigation bars; this keeps content clear of them and of the keyboard. */
    fun Activity.show(root: View) {
        // Android 11 and later report the bars and keyboard this way; older versions use the theme's bar colour and resize for the keyboard.
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { v, i: WindowInsets ->
                val bars = i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                i
            }
            window.decorView.post { window.insetsController?.setSystemBarsAppearance(WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS) }
        } else {
            root.fitsSystemWindows = true
        }
        root.setBackgroundColor(bg)
        setContentView(root)
    }
}
