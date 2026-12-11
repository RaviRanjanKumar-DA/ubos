package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class TemplatesTest {
    private val lead = mapOf("name" to "Asha", "mobile" to "+919876543210", "city" to "Patna", "owner" to "Arjun")

    @Test fun whatsappNumberedVariables() =
        assertEquals("Hi Asha, Arjun from UBOS here. Your audit in Patna is due.", Templates.fill("Hi {{1}}, {{2}} from UBOS here. Your audit in {{3}} is due.", listOf("name", "owner", "city"), lead))

    @Test fun smsDltVariablesInOrder() =
        assertEquals("Dear Asha, call 1800 now", Templates.fill("Dear {#var#}, call {#var#} now", listOf("name", "text:1800"), lead))

    @Test fun customFieldsAndNamedPlaceholders() =
        assertEquals("Asha: 3BHK", Templates.fill("{{name}}: {{1}}", listOf("cf:property_type"), lead, mapOf("property_type" to "3BHK")))

    @Test fun missingValuesAreEmpty() = assertEquals("Hi !", Templates.fill("Hi {{1}}!{{2}}", listOf("cf:none"), lead))

    @Test fun whatsappNumbers() {
        assertEquals("919876543210", Templates.waNumber("98765 43210"))
        assertEquals("919876543210", Templates.waNumber("09876543210"))
        assertEquals("919876543210", Templates.waNumber("+91 98765 43210"))
    }
}
