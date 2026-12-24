package app.ubos.mobile

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** The look of the app in one place: colours, text, cards, tags, bars and the layout of a screen. */
object Ui {
    val brand = Color.parseColor("#0F5C4C")
    /** The bright end of the green on top of the screens. */
    val glow = Color.parseColor("#13765D")
    val brandDeep = Color.parseColor("#0A4337")
    val pale = Color.parseColor("#CFE6DD")
    val soft = Color.parseColor("#E4F1EC")
    val ink = Color.parseColor("#14211D")
    val muted = Color.parseColor("#5B6964")
    val faint = Color.parseColor("#8A9691")
    val line = Color.parseColor("#E3E9E6")
    /** The edge of a card: the shadow does most of the work. */
    val hair = Color.parseColor("#EAEFEC")
    val fieldLine = Color.parseColor("#C9D3CE")
    val bg = Color.parseColor("#F4F7F5")
    val grey = Color.parseColor("#EDF1EF")
    val bad = Color.parseColor("#B93222")
    val badBg = Color.parseColor("#FCEBE8")
    val ok = Color.parseColor("#14753F")
    val okBg = Color.parseColor("#E2F5E9")
    val warn = Color.parseColor("#8A5200")
    val warnBg = Color.parseColor("#FFF1D9")
    val info = Color.parseColor("#24589E")
    val infoBg = Color.parseColor("#E6EFFA")
    val wa = Color.parseColor("#0E7F48")
    val waBg = Color.parseColor("#DDF6E6")
    val saffron = Color.parseColor("#F6B04A")

    /** The app brings its own typeface (Inter, as on the website), so a decorative system font does not change it. */
    private var regular: Typeface? = null
    private var strong: Typeface? = null
    private fun Context.face(bold: Boolean): Typeface = (if (bold) strong else regular) ?: resources.getFont(if (bold) R.font.inter_semibold else R.font.inter_regular).also { if (bold) strong = it else regular = it }

    fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    // ── Shapes ──

    fun Context.round(fill: Int, radius: Int = 12, stroke: Int? = null, width: Int = 1) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat(); if (stroke != null) setStroke(dp(width), stroke)
    }

    /** A shape that answers a touch with a ripple. */
    fun Context.pressable(fill: Int, radius: Int = 12, stroke: Int? = null): Drawable {
        val onDark = Color.alpha(fill) == 255 && Color.luminance(fill) < 0.4f
        return RippleDrawable(ColorStateList.valueOf(if (onDark) 0x33FFFFFF else 0x1F0F5C4C), round(fill, radius, stroke), round(Color.WHITE, radius))
    }

    /** Lifts a card off the page with a soft green-grey shadow. */
    fun <V : View> V.lift(by: Int = 2): V = apply {
        elevation = by * resources.displayMetrics.density
        if (Build.VERSION.SDK_INT >= 28) { outlineAmbientShadowColor = 0x40123A30; outlineSpotShadowColor = 0x59123A30 }
    }

    /** Gives way a little while it is pressed. */
    fun <V : View> V.springy(): V = apply {
        fun to(v: Float) = android.animation.ObjectAnimator.ofPropertyValuesHolder(this, android.animation.PropertyValuesHolder.ofFloat("scaleX", v), android.animation.PropertyValuesHolder.ofFloat("scaleY", v)).setDuration(110)
        stateListAnimator = android.animation.StateListAnimator().apply { addState(intArrayOf(android.R.attr.state_pressed), to(0.95f)); addState(intArrayOf(), to(1f)) }
    }

    /** Comes up into place, a moment after the one before it. */
    fun <V : View> V.rise(turn: Int = 0): V = apply {
        alpha = 0f; translationY = 14 * resources.displayMetrics.density
        animate().alpha(1f).translationY(0f).setStartDelay(turn * 45L).setDuration(260).setInterpolator(android.view.animation.DecelerateInterpolator()).start()
    }

    /** The same colour, lighter by `share`. */
    fun lighter(c: Int, share: Float) = Color.rgb((Color.red(c) + (255 - Color.red(c)) * share).toInt(), (Color.green(c) + (255 - Color.green(c)) * share).toInt(), (Color.blue(c) + (255 - Color.blue(c)) * share).toInt())
    fun Context.blend(from: Int, to: Int, radius: Int) = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(from, to)).apply { cornerRadius = dp(radius).toFloat() }

    // ── Text and pictures ──

    fun Context.label(s: CharSequence, size: Float = 15f, color: Int = ink, bold: Boolean = false) = TextView(this).apply {
        text = s; setTextSize(TypedValue.COMPLEX_UNIT_SP, size); setTextColor(color); typeface = face(bold)
    }

    /** The short name under a picture button. Its size does not follow the phone's text size, or it would not fit. */
    fun Context.caption(s: String, size: Float = 13f, color: Int = ink) = label(s, size, color, true).oneLine().apply {
        setTextSize(TypedValue.COMPLEX_UNIT_DIP, size); gravity = Gravity.CENTER; layoutParams = LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL }
    }

    fun TextView.oneLine() = apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END }

    fun Context.icon(res: Int, tint: Int? = ink) = ImageView(this).apply { setImageResource(res); if (tint != null) imageTintList = ColorStateList.valueOf(tint) }

    /** A round button with only a picture; `desc` is read aloud by the phone's screen reader. */
    fun Context.iconButton(res: Int, desc: String, tint: Int = ink, fill: Int = Color.TRANSPARENT, click: () -> Unit) = icon(res, tint).apply {
        scaleType = ImageView.ScaleType.CENTER; contentDescription = desc; background = pressable(fill, 24); setOnClickListener { click() }
        minimumWidth = dp(48); minimumHeight = dp(48)
    }

    private val avatarColors = listOf("#E4F1EC" to "#0F5C4C", "#E6EFFA" to "#24589E", "#FFF1D9" to "#8A5200", "#F1E9FA" to "#6A3FA0", "#FCE9EF" to "#A32E5B", "#E3F3F6" to "#1B6575")

    /** A coloured circle with the first letters of a name, so a person is found at a glance. */
    fun Context.avatar(name: String, size: Int = 44): TextView {
        val (fill, fg) = avatarColors[Math.floorMod(name.hashCode(), avatarColors.size)]
        return label(initials(name), size * 0.36f, Color.parseColor(fg), true).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_DIP, size * 0.36f); gravity = Gravity.CENTER; background = round(Color.parseColor(fill), size / 2)
            layoutParams = LinearLayout.LayoutParams(dp(size), dp(size)); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
    }

    fun initials(name: String): String = name.split(' ', '(', '.').filter { it.firstOrNull()?.isLetterOrDigit() == true }.let { p -> (listOfNotNull(p.firstOrNull()) + p.drop(1).takeLast(1)).joinToString("") { it.first().uppercase() } }.ifEmpty { "#" }

    // ── Buttons ──

    fun Context.primary(s: String, icon: Int? = null, click: () -> Unit) = Btn(this, s, icon, Color.WHITE, brand, null, click)
    fun Context.tonal(s: String, icon: Int? = null, fg: Int = brand, fill: Int = soft, click: () -> Unit) = Btn(this, s, icon, fg, fill, null, click)
    fun Context.outline(s: String, icon: Int? = null, click: () -> Unit) = Btn(this, s, icon, brand, Color.WHITE, fieldLine, click)
    fun Context.quiet(s: String, icon: Int? = null, fg: Int = brand, click: () -> Unit) = Btn(this, s, icon, fg, Color.TRANSPARENT, null, click)

    // ── Cards, tags and rows ──

    fun Context.vertical() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    fun Context.row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    fun Context.column(pad: Int = 16) = vertical().apply { setPadding(dp(pad), dp(pad), dp(pad), dp(pad)) }

    /** A white card, the building block of every screen. With `click` the whole card can be tapped. */
    fun Context.card(pad: Int = 16, click: (() -> Unit)? = null) = vertical().apply {
        background = if (click == null) round(Color.WHITE, 18, hair) else pressable(Color.WHITE, 18, hair)
        lift(); if (click != null) springy()
        // Never less than the border, so rows inside do not paint over it.
        dp(pad).coerceAtLeast(dp(1)).let { setPadding(it, it, it, it) }; if (click != null) setOnClickListener { click() }
    }

    /** Rows in one card with lines between them. The border is drawn over the rows, so the corners stay clean. */
    fun Context.listCard(rows: List<View>, indent: Int = 16) = vertical().apply {
        background = round(Color.WHITE, 18); foreground = round(Color.TRANSPARENT, 18, hair); clipToOutline = true; lift()
        rows.forEachIndexed { i, v -> if (i > 0) addView(divider().apply { (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(indent) }); addView(v) }
    }

    /** A small red number on a picture: what is waiting. */
    fun Context.badge() = label("", 11f, Color.WHITE, true).apply { setTextSize(TypedValue.COMPLEX_UNIT_DIP, 11f); gravity = Gravity.CENTER; minWidth = dp(18); background = round(bad, 9); setPadding(dp(5), 0, dp(5), 0) }

    fun Context.tag(s: String, fg: Int = brand, fill: Int = soft) = label(s, 12f, fg, true).apply { oneLine(); background = round(fill, 6); setPadding(dp(8), dp(3), dp(8), dp(3)) }

    /** Lead status in the colour people expect: hot red, warm amber, cold blue. */
    fun Context.statusTag(status: String): TextView {
        val (fg, fill) = when (status.lowercase()) { "hot" -> bad to badBg; "warm" -> warn to warnBg; "cold" -> info to infoBg; "fresh", "new" -> ok to okBg; else -> muted to grey }
        return tag(Words.pretty(status), fg, fill)
    }

    /** Tags side by side; what does not fit goes to the next line. */
    fun Context.tags(items: List<View>) = Flow(this).apply { items.forEach { addView(it) } }

    /** A choice among a few, in a chip; `on` paints it filled. */
    fun Context.chip(s: String, on: Boolean, icon: Int? = null, click: () -> Unit) = row().apply {
        gravity = Gravity.CENTER; background = if (on) pressable(brand, 20) else pressable(Color.WHITE, 20, fieldLine)
        minimumHeight = dp(40); setPadding(dp(14), 0, dp(if (icon == null) 14 else 8), 0); isSelected = on
        addView(label(s, 14f, if (on) Color.WHITE else ink, true).oneLine())
        if (icon != null) addView(icon(icon, if (on) Color.WHITE else muted), LinearLayout.LayoutParams(dp(20), dp(20)).apply { leftMargin = dp(2) })
        setOnClickListener { click() }
    }

    /** Two to four choices in one bar, like Today / 7 days / 30 days. */
    fun Context.segments(names: List<String>, selected: Int, click: (Int) -> Unit) = row().apply {
        background = round(grey, 12); setPadding(dp(4), dp(4), dp(4), dp(4))
        names.forEachIndexed { i, n ->
            addView(label(n, 14f, if (i == selected) brand else muted, true).apply { gravity = Gravity.CENTER; isSelected = i == selected; background = if (i == selected) round(Color.WHITE, 9, line) else pressable(Color.TRANSPARENT, 9); setOnClickListener { if (i != selected) click(i) } }, LinearLayout.LayoutParams(0, dp(40), 1f))
        }
    }

    fun Context.section(s: String, count: Int? = null) = row().apply {
        setPadding(dp(2), dp(20), 0, dp(8))
        addView(label(s, 16f, ink, true))
        if (count != null) addView(label("$count", 13f, muted, true).apply { gravity = Gravity.CENTER; minWidth = dp(24); background = round(line, 12); setPadding(dp(7), dp(2), dp(7), dp(2)) }, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(8) })
    }

    fun Context.divider() = View(this).apply { setBackgroundColor(line); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) }

    /** What a list says when there is nothing in it, or when it could not be loaded, with the way forward. */
    fun Context.empty(icon: Int, title: String, text: String, action: String? = null, click: () -> Unit = {}) = vertical().apply {
        gravity = Gravity.CENTER_HORIZONTAL; setPadding(dp(24), dp(48), dp(24), dp(32))
        addView(icon(icon, brand).apply { scaleType = ImageView.ScaleType.CENTER; background = round(soft, 32) }, LinearLayout.LayoutParams(dp(64), dp(64)))
        addView(gap(label(title, 17f, ink, true).apply { gravity = Gravity.CENTER }, 16))
        addView(gap(label(text, 14f, muted).apply { gravity = Gravity.CENTER; setLineSpacing(0f, 1.15f) }, 6))
        if (action != null) addView(tonal(action, null) { click() }, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(20) })
    }

    /** A strip above the content: no connection, missing permission. */
    fun Context.notice(icon: Int, text: String, action: String?, fg: Int = warn, fill: Int = warnBg, click: () -> Unit = {}) = row().apply {
        background = pressable(fill, 12); setPadding(dp(14), dp(12), dp(14), dp(12))
        addView(icon(icon, fg), LinearLayout.LayoutParams(dp(20), dp(20)))
        addView(label(text, 14f, fg), LinearLayout.LayoutParams(0, -2, 1f).apply { leftMargin = dp(10) })
        if (action != null) { addView(label(action, 14f, fg, true).apply { setPadding(dp(12), 0, 0, 0) }); setOnClickListener { click() } }
    }

    /** Grey blocks in the shape of the content while it loads. */
    fun Context.loading(rows: Int = 4) = vertical().apply {
        contentDescription = "Loading"
        android.animation.ObjectAnimator.ofFloat(this, "alpha", 1f, 0.45f).apply { duration = 750; repeatMode = android.animation.ValueAnimator.REVERSE; repeatCount = android.animation.ValueAnimator.INFINITE }.let { pulse ->
            addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener { override fun onViewAttachedToWindow(v: View) = pulse.start(); override fun onViewDetachedFromWindow(v: View) = pulse.cancel() })
        }
        repeat(rows) { addView(View(this@loading).apply { background = round(grey, 16) }, lp(h = dp(76)).apply { bottomMargin = dp(10) }) }
    }

    // ── Messages ──

    fun Context.toast(s: String) = android.widget.Toast.makeText(this, s, if (s.length > 40) android.widget.Toast.LENGTH_LONG else android.widget.Toast.LENGTH_SHORT).show()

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

    /** The same for a button: it shows that it is working and cannot be pressed twice. */
    fun <T> Activity.work(b: Btn, job: () -> T, fail: (String) -> Unit = { toast(it) }, ok: (T) -> Unit) {
        b.busy = true
        work(job, { b.busy = false; fail(it) }) { b.busy = false; ok(it) }
    }

    // ── Layout ──

    fun lp(w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT) = LinearLayout.LayoutParams(w, h)
    fun <V : View> Context.gap(view: V, top: Int): V { view.layoutParams = (view.layoutParams as? LinearLayout.LayoutParams ?: lp()).apply { topMargin = dp(top) }; return view }

    fun Context.scroll(v: View) = ScrollView(this).apply { addView(v); isFillViewport = true; isVerticalScrollBarEnabled = false }

    /** The white bar on top of a screen: back arrow, title, and buttons at the end. */
    fun Activity.topBar(title: String, vararg actions: View, back: () -> Unit = { finish() }) = row().apply {
        setBackgroundColor(Color.WHITE); setPadding(dp(4), dp(4), dp(8), dp(4))
        addView(iconButton(R.drawable.ic_arrow_back, "Back") { back() }, LinearLayout.LayoutParams(dp(48), dp(48)))
        addView(label(title, 19f, ink, true).apply { oneLine(); setPadding(dp(4), 0, dp(8), 0) }, LinearLayout.LayoutParams(0, -2, 1f))
        actions.forEach { addView(it) }
    }

    /** The white bar at the bottom that keeps a screen's main button in reach, above the keyboard. */
    fun Context.bottomBar(vararg buttons: View) = row().apply {
        setBackgroundColor(Color.WHITE); setPadding(dp(16), dp(10), dp(16), dp(10))
        buttons.forEachIndexed { i, b -> addView(b, LinearLayout.LayoutParams(0, -2, if (i == buttons.lastIndex) 2f else 1f).apply { if (i > 0) leftMargin = dp(10) }) }
    }

    /**
     * Puts a screen together: a bar on top, the content, a bar at the bottom. Android draws apps under the status and
     * navigation bars, so the top and bottom bars are made taller by that much, and everything moves up for the
     * keyboard. `hideWhenTyping`: the bottom bar goes away while the keyboard is open (the tabs of the main screen).
     */
    fun Activity.show(top: View, content: View, bottom: View? = null, darkTop: Boolean = false, hideWhenTyping: Boolean = false) {
        val root = vertical().apply { clipChildren = false; setBackgroundColor(bg); isFocusableInTouchMode = true }
        root.addView(top)
        if (!darkTop) root.addView(divider())
        root.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))
        if (bottom != null) { root.addView(divider()); root.addView(bottom) }
        val topPad = top.paddingTop
        val end = bottom ?: content
        val endPad = end.paddingBottom
        if (bottom == null) (content as? ViewGroup)?.clipToPadding = false // the last lines scroll behind the navigation bar
        if (Build.VERSION.SDK_INT >= 30) {
            @Suppress("DEPRECATION") window.setDecorFitsSystemWindows(false)
            @Suppress("DEPRECATION") run { window.statusBarColor = Color.TRANSPARENT; window.navigationBarColor = Color.TRANSPARENT }
            root.setOnApplyWindowInsetsListener { v, i: WindowInsets ->
                val bars = i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val keyboard = i.getInsets(WindowInsets.Type.ime()).bottom
                val typing = keyboard > bars.bottom
                v.setPadding(bars.left, 0, bars.right, if (typing) keyboard else 0)
                top.setPadding(top.paddingLeft, topPad + bars.top, top.paddingRight, top.paddingBottom)
                end.setPadding(end.paddingLeft, end.paddingTop, end.paddingRight, endPad + if (typing) 0 else bars.bottom)
                if (hideWhenTyping) bottom?.visibility = if (typing) View.GONE else View.VISIBLE
                WindowInsets.CONSUMED
            }
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.decorView.post { window.insetsController?.setSystemBarsAppearance(if (darkTop) WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS else light, light) }
        } else {
            @Suppress("DEPRECATION") run {
                root.fitsSystemWindows = true
                window.statusBarColor = if (darkTop) brandDeep else Color.WHITE
                window.decorView.systemUiVisibility = (if (darkTop) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            }
        }
        setContentView(root)
    }
}

/** A button with an optional picture. While `busy` it shows a spinner and ignores taps, so nothing is sent twice. */
class Btn(ctx: Context, s: String, icon: Int?, private val fg: Int, fill: Int, stroke: Int?, click: () -> Unit) : FrameLayout(ctx) {
    private val inner = LinearLayout(ctx).apply { gravity = Gravity.CENTER }
    private val words: TextView
    private val spinner = android.widget.ProgressBar(ctx).apply { indeterminateTintList = ColorStateList.valueOf(fg); visibility = GONE }

    init {
        with(Ui) {
            words = ctx.label(s, 15f, fg, true).oneLine()
            background = ctx.pressable(fill, 12, stroke); minimumHeight = ctx.dp(48); setPadding(ctx.dp(14), 0, ctx.dp(14), 0)
            if (icon != null) inner.addView(ctx.icon(icon, fg), LinearLayout.LayoutParams(ctx.dp(20), ctx.dp(20)).apply { rightMargin = ctx.dp(8) })
            inner.addView(words)
            addView(inner, LayoutParams(-2, -2, Gravity.CENTER))
            addView(spinner, LayoutParams(ctx.dp(24), ctx.dp(24), Gravity.CENTER))
        }
        setOnClickListener { click() }
    }

    var text: CharSequence get() = words.text; set(v) { words.text = v }
    var busy = false
        set(v) { field = v; isClickable = !v; inner.visibility = if (v) INVISIBLE else VISIBLE; spinner.visibility = if (v) VISIBLE else GONE }

    override fun setEnabled(on: Boolean) { super.setEnabled(on); alpha = if (on) 1f else 0.45f }
    override fun getAccessibilityClassName(): CharSequence = android.widget.Button::class.java.name
}

/** Lays its children out like words in a sentence: left to right, then the next line. */
class Flow(ctx: Context, private val space: Int = 6) : ViewGroup(ctx) {
    private fun gap() = (space * resources.displayMetrics.density).toInt()

    /** Walks the lines; returns the height they need. */
    private fun walk(width: Int, place: Boolean): Int {
        var x = 0; var y = 0; var tall = 0
        for (i in 0 until childCount) {
            val c = getChildAt(i)
            if (x > 0 && x + c.measuredWidth > width) { x = 0; y += tall + gap(); tall = 0 }
            if (place) c.layout(paddingLeft + x, paddingTop + y, paddingLeft + x + c.measuredWidth, paddingTop + y + c.measuredHeight)
            x += c.measuredWidth + gap(); tall = maxOf(tall, c.measuredHeight)
        }
        return y + tall
    }

    override fun onMeasure(w: Int, h: Int) {
        val width = MeasureSpec.getSize(w)
        val room = width - paddingLeft - paddingRight
        for (i in 0 until childCount) getChildAt(i).measure(MeasureSpec.makeMeasureSpec(room, MeasureSpec.AT_MOST), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
        setMeasuredDimension(width, walk(room, false) + paddingTop + paddingBottom)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) { walk(r - l - paddingLeft - paddingRight, true) }
}

/** A ring that is filled as far as `part` of `whole`, with the share in the middle. */
class Ring(ctx: Context, private val part: Int, private val whole: Int, private val color: Int, private val track: Int, private val text: Int) : View(ctx) {
    private val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    init { contentDescription = "${share()} percent" }
    private fun share() = if (whole > 0) Math.round(part * 100f / whole) else 0
    /** How much of the way it has been drawn. */
    private var drawn = 1f

    fun grow() = apply { android.animation.ValueAnimator.ofFloat(0f, 1f).apply { duration = 700; interpolator = android.view.animation.DecelerateInterpolator(); addUpdateListener { drawn = it.animatedValue as Float; invalidate() } }.start() }

    override fun onDraw(c: android.graphics.Canvas) {
        val w = width * 0.11f
        val r = android.graphics.RectF(w, w, width - w, height - w)
        p.style = android.graphics.Paint.Style.STROKE; p.strokeWidth = w; p.strokeCap = android.graphics.Paint.Cap.ROUND
        p.color = track; c.drawArc(r, 0f, 360f, false, p)
        if (part > 0 && whole > 0) { p.color = color; c.drawArc(r, -90f, 360f * drawn * minOf(part, whole) / whole, false, p) }
        p.style = android.graphics.Paint.Style.FILL; p.color = text; p.textAlign = android.graphics.Paint.Align.CENTER; p.textSize = width * 0.24f; p.typeface = resources.getFont(R.font.inter_semibold)
        c.drawText("${Math.round(share() * drawn)}%", width / 2f, height / 2f - (p.ascent() + p.descent()) / 2, p)
    }
}

/** The green behind the top of a screen, with the waves of the UBOS logo spreading out from its corner. */
class Waves(ctx: Context, private val bottom: Int = 0, private val top: Int = 0) : Drawable() {
    private val d = ctx.resources.displayMetrics.density
    private val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    private val shape = android.graphics.Path()

    override fun onBoundsChange(b: android.graphics.Rect) {
        val r = bottom * d; val t = top * d
        shape.reset()
        shape.addRoundRect(android.graphics.RectF(b), floatArrayOf(t, t, t, t, r, r, r, r), android.graphics.Path.Direction.CW)
        p.shader = android.graphics.LinearGradient(b.left.toFloat(), 0f, b.right.toFloat(), 0f, Ui.glow, Ui.brandDeep, android.graphics.Shader.TileMode.CLAMP)
    }

    override fun draw(c: android.graphics.Canvas) {
        p.style = android.graphics.Paint.Style.FILL; p.alpha = 255
        c.drawPath(shape, p)
        c.save(); c.clipPath(shape)
        val line = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { style = android.graphics.Paint.Style.STROKE; strokeWidth = 14 * d; color = Color.WHITE }
        val x = bounds.right - 34 * d; val y = bounds.top + 34 * d
        for (i in 0..4) { line.alpha = 17 - i * 3; c.drawCircle(x, y, (34 + i * 38) * d, line) }
        c.restore()
    }

    /** A card with this background casts a shadow of its own shape. */
    override fun getOutline(o: android.graphics.Outline) = o.setRoundRect(bounds, top * d)
    override fun setAlpha(a: Int) {}
    override fun setColorFilter(f: android.graphics.ColorFilter?) {}
    @Deprecated("Asked for by Android") override fun getOpacity() = android.graphics.PixelFormat.TRANSLUCENT
}
