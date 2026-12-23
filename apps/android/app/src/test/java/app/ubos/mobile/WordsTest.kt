package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class WordsTest {
    @Test fun moneyIsGroupedTheIndianWay() = assertEquals(listOf("₹900", "₹5,100", "₹2,50,000", "₹1,20,00,000", "₹99.50"), listOf(900.0, 5100.0, 250000.0, 12000000.0, 99.5).map(Words::rupees))
    @Test fun anUnansweredCallSaysWhyOnce() = assertEquals(listOf("Switched off", "Not answered"), listOf(Words.result(0, false, "switched_off"), Words.result(0, false, null)))
}
