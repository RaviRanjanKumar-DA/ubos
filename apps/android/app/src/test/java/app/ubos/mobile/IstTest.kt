package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class IstTest {
    private val now = Ist.at(2026, 11, 23, 0, 30) // 23 Dec, half past midnight in India: still the 22nd in UTC

    @Test fun daysChangeAtMidnightInIndia() {
        assertEquals("Today", Ist.dayName(Ist.at(2026, 11, 23, 23, 0), now))
        assertEquals("Yesterday", Ist.dayName(Ist.at(2026, 11, 22, 23, 50), now))
        assertEquals("Tomorrow", Ist.near(Ist.at(2026, 11, 24, 11, 0), now).substringBefore(","))
    }

    @Test fun saysHowLateAFollowUpIs() {
        assertEquals("1 min late", Ist.late(now - 5_000, now))
        assertEquals("25 min late", Ist.late(now - 25 * 60_000L, now))
        assertEquals("3 h late", Ist.late(now - 200 * 60_000L, now))
        assertEquals("1 day late", Ist.late(now - 30 * 3_600_000L, now))
        assertEquals("2 days late", Ist.late(now - 50 * 3_600_000L, now))
    }

    @Test fun offersOnlyMomentsStillAhead() {
        val evening = Ist.at(2026, 11, 23, 19, 0)
        assertEquals(listOf("In 1 hour", "Tomorrow, 11 AM", "In 3 days", "In a week"), Ask.soon(evening).map { it.first })
    }
}
