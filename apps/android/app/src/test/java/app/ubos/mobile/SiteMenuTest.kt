package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
}
