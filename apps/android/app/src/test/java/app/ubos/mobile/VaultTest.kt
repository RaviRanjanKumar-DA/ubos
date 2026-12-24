package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class VaultTest {
    private val key = Vault.newKey()
    private val text = """{"leads":[{"name":"सीमा","mobile":"+919811000001"}]}"""

    @Test fun opensOnlyWithItsKey() {
        val sealed = Vault.seal(text, key)
        assertEquals(text, Vault.open(sealed, key))
        assertNull(Vault.open(sealed, Vault.newKey()))
        assertFalse(String(sealed, Charsets.ISO_8859_1).contains("9811000001"))
    }

    @Test fun aChangedFileIsRefused() {
        val sealed = Vault.seal(text, key)
        sealed[sealed.size - 1] = (sealed[sealed.size - 1].toInt() xor 1).toByte()
        assertNull(Vault.open(sealed, key))
        assertNull(Vault.open(ByteArray(0), key))
        assertNull(Vault.open(ByteArray(40), key))
    }

    @Test fun filesFromOlderVersionsStillOpen() {
        assertEquals(text, Vault.open(text.toByteArray(), key))
        assertEquals("[]", Vault.open("[]".toByteArray(), key))
    }
}
