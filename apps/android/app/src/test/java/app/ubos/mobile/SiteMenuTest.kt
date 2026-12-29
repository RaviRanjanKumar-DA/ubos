package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SiteMenuTest {
    private val web = "https://ubos.in"
    private val id = "3f1c2d4e-1111-2222-3333-444455556666"

    @Test fun ourOwnLinksOpenInTheApp() {
        assertEquals("/app/tickets/5", SiteMenu.path("/app/tickets/5", web))
        assertEquals("/app/chat?c=1", SiteMenu.path("https://ubos.in/app/chat?c=1", web))
    }

    @Test fun otherSitesDoNot() {
        assertNull(SiteMenu.path("https://ubos.in.example.com/app", web))
        assertNull(SiteMenu.path("//example.com/app", web))
        assertNull(SiteMenu.path("https://example.com", web))
        assertNull(SiteMenu.path("https://ubos.in/app", ""))
        assertNull(SiteMenu.path(null, web))
    }

    @Test fun aLeadLinkOpensTheLeadScreen() {
        assertEquals(id, SiteMenu.leadId("/app/leads/$id"))
        assertEquals(id, SiteMenu.leadId("https://ubos.in/app/leads/$id?tab=calls"))
        assertNull(SiteMenu.leadId("/app/leads"))
        assertNull(SiteMenu.leadId("/app/leads/import"))
        assertNull(SiteMenu.leadId(null))
    }

    @Test fun aLinkToAClosedPageIsShut() {
        val closed = setOf("/app/leads", "/app/hr"); val open = setOf("/app/invoices", "/app/hr/leave")
        fun shut(link: String?) = SiteMenu.shut(link, web, closed, open)
        assertTrue(shut("/app/leads/$id"))
        assertTrue(shut("https://ubos.in/app/leads?tab=mine"))
        assertTrue(shut("/app/hr/employees"))
        assertFalse(shut("/app/hr/leave/5"))
        assertFalse(shut("/app/invoices/7#payments"))
        assertFalse(shut("/app/profile"))
        assertFalse(shut(null))
    }

    @Test fun theBarShowsTheMainPagesOfTheRole() {
        fun main(vararg p: Pair<String, String>) = SiteMenu.main(p.map { (href, group) -> Page(href, href, "", group) }).map { it.href }
        assertEquals(listOf("/app/invoices", "/app/chat"), main("/app/chat" to "work", "/app/expenses" to "finance", "/app/invoices" to "finance"))
        assertEquals(listOf("/app/orders", "/app/projects"), main("/app/projects" to "projects", "/app/orders" to "sales"))
        assertEquals(emptyList<String>(), main("/app/unknown" to "x"))
    }

    @Test fun aModuleShowsItsSections() {
        fun page(name: String, section: String?) = Page("/app/$name", name, "", "x", section)
        val two = Module("x", "X", null, listOf(page("a", "One"), page("b", "One"), page("c", "Two")))
        assertEquals(listOf("One" to 2, "Two" to 1), two.sections.map { it.first to it.second.size })
        val one = Module("x", "X", null, listOf(page("a", "One"), page("b", "One")))
        assertEquals(listOf(null to 2), one.sections.map { it.first to it.second.size })
    }

    @Test fun aTeachersBarOpensTheBatches() {
        val pages = listOf(Page("/app/chat", "", "", "work"), Page("/app/events", "", "", "events"), Page("/app/batches", "", "", "events"))
        assertEquals(listOf("/app/batches", "/app/chat"), SiteMenu.main(pages).map { it.href })
    }
}
