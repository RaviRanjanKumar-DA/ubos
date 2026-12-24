package app.ubos.mobile

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Pure helpers, kept free of Android classes so they can be unit tested. */
object Phones {
    /** Numbers are compared on their last 10 digits, so +91 and 0 prefixes do not matter. */
    fun key(number: String?): String = (number ?: "").filter { it.isDigit() }.takeLast(10)

    fun externalId(deviceId: String, callLogId: Long, startedAt: Long) = "$deviceId:$callLogId:$startedAt"
}

/** Finds the phone's own recording of a call. Pure, so it can be tested. */
object Recordings {
    /** An answered call in the phone's call log. */
    data class Call(val key: String, val startedAt: Long, val talkSec: Int)

    /**
     * The call a recording belongs to. A recorder finishes its file as the call ends, so it is the last call that had
     * ended by then, at most 3 minutes before. A number in the file's name decides between calls close together.
     * It is asked over every call of the phone: the recording of a personal call is recognised as one and never sent.
     */
    fun owner(name: String, savedAt: Long, calls: List<Call>): Call? {
        val digits = name.filter { it.isDigit() }
        val near = calls.filter { it.talkSec > 0 }.filter { val end = it.startedAt + it.talkSec * 1000L; savedAt >= end - 3_000 && savedAt <= end + 180_000 }
        return near.filter { it.key.length >= 10 && it.key in digits }.maxByOrNull { it.startedAt } ?: near.maxByOrNull { it.startedAt }
    }

    private val TYPES = mapOf("mp3" to "audio/mpeg", "m4a" to "audio/mp4", "mp4" to "audio/mp4", "aac" to "audio/aac", "amr" to "audio/amr", "awb" to "audio/amr-wb", "3gp" to "audio/3gpp", "3ga" to "audio/3gpp", "wav" to "audio/wav", "ogg" to "audio/ogg", "opus" to "audio/ogg")
    /** The sound type of a file, or null when it is not a sound. Recorders often save .m4a, .3gp and .amr without a proper type. */
    fun type(name: String, given: String?): String? = given?.lowercase()?.takeIf { it.startsWith("audio/") } ?: TYPES[name.substringAfterLast('.', "").lowercase()]

    /** The chosen folder as people know it: "primary:Recordings/Call" → "Recordings/Call". */
    fun folderName(id: String): String = id.substringAfter(':').trim('/').ifEmpty { "Phone storage" }
}

/** How codes, lengths and money are written for people. */
object Words {
    fun pretty(code: String) = code.replace('_', ' ').replaceFirstChar { it.uppercase() }
    fun duration(sec: Int): String = if (sec >= 3600) "${sec / 3600}h ${sec % 3600 / 60}m" else if (sec >= 60) "${sec / 60}m ${sec % 60}s" else "${sec}s"

    /** Rupees the Indian way: ₹2,50,000. */
    fun rupees(v: Double): String = (if (v < 0) "-₹" else "₹") + Math.abs(v).let { a -> val whole = a.toLong().toString(); val head = whole.dropLast(3); (if (head.isEmpty()) "" else head.reversed().chunked(2).joinToString(",").reversed() + ",") + whole.takeLast(3) + (Math.round((a - a.toLong()) * 100).let { p -> if (p in 1..99) ".%02d".format(p) else "" }) }

    /** "2m 10s · Interested", or for a call nobody answered only what was noted: "Switched off". */
    fun result(talk: Int, answered: Boolean, disposition: String?): String = if (answered) duration(talk) + (disposition?.let { " · " + pretty(it) } ?: "") else disposition?.let(::pretty) ?: "Not answered"
}

/** UBOS shows every date in IST, whatever the phone is set to. */
object Ist {
    val zone: TimeZone = TimeZone.getTimeZone("Asia/Kolkata")
    private fun fmt(p: String) = SimpleDateFormat(p, Locale("en", "IN")).apply { timeZone = zone }
    fun dateTime(ms: Long): String = fmt("d MMM, h:mm a").format(Date(ms))
    fun date(ms: Long): String = fmt("d MMM").format(Date(ms))
    fun time(ms: Long): String = fmt("h:mm a").format(Date(ms))
    /** "Today, 5:10 pm", "Tomorrow, 11:00 am", "Yesterday, 4:31 pm", else the date. */
    fun near(ms: Long, now: Long): String = when (days(now, ms)) { 0L -> "Today, " + time(ms); 1L -> "Tomorrow, " + time(ms); -1L -> "Yesterday, " + time(ms); else -> dateTime(ms) }
    fun dayName(ms: Long, now: Long): String = when (days(now, ms)) { 0L -> "Today"; -1L -> "Yesterday"; else -> fmt("EEE, d MMM").format(Date(ms)) }
    /** How long a follow-up has been waiting: "25 min late", "3 h late", "2 days late". */
    fun late(ms: Long, now: Long): String { val min = (now - ms) / 60_000; return if (min < 60) "${maxOf(min, 1)} min late" else if (min < 1440) "${min / 60} h late" else (min / 1440).let { if (it == 1L) "1 day late" else "$it days late" } }
    /** Calendar days in IST from one moment to another. */
    private fun days(from: Long, to: Long): Long { val off = zone.rawOffset; return Math.floorDiv(to + off, 86_400_000L) - Math.floorDiv(from + off, 86_400_000L) }
    fun weekday(ms: Long): String = fmt("EEE").format(Date(ms))
    fun day(ms: Long): String = fmt("yyyy-MM-dd").format(Date(ms))
    fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    fun parse(iso: String?): Long? {
        if (iso.isNullOrBlank()) return null
        return try { SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.parse(iso)?.time } catch (_: Exception) { null }
    }
    /** The moment a given IST date and time happens. */
    fun at(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long =
        java.util.Calendar.getInstance(zone).apply { clear(); set(year, month, day, hour, minute, 0) }.timeInMillis
    fun endOfToday(now: Long): Long = java.util.Calendar.getInstance(zone).apply { timeInMillis = now; set(java.util.Calendar.HOUR_OF_DAY, 23); set(java.util.Calendar.MINUTE, 59); set(java.util.Calendar.SECOND, 59) }.timeInMillis
    fun daysAhead(now: Long, days: Int, hour: Int): Long = java.util.Calendar.getInstance(zone).apply { timeInMillis = now; add(java.util.Calendar.DAY_OF_YEAR, days); set(java.util.Calendar.HOUR_OF_DAY, hour); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 0); set(java.util.Calendar.MILLISECOND, 0) }.timeInMillis
}
