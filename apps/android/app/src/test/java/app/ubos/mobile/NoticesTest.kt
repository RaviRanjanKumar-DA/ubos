package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NoticesTest {
    private fun n(id: String, at: Long, type: String = "lead") = Notice(id, type, "New lead", null, at, null, null)

    @Test fun eachIsShownOnce() = assertEquals(listOf("b"), Notices.fresh(listOf(n("a", 20), n("b", 30)), setOf("a"), 10).map { it.id })
    @Test fun backlogFromBeforeSignInStaysQuiet() = assertEquals(listOf("b"), Notices.fresh(listOf(n("a", 5), n("b", 30)), emptySet(), 10).map { it.id })
    @Test fun newLeadsRingAndTheDailySummaryDoesNot() { assertTrue(n("a", 1).urgent); assertTrue(n("a", 1, "task").urgent); assertFalse(n("a", 1, "digest").urgent) }
}
