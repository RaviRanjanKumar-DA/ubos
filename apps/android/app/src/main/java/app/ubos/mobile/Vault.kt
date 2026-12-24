package app.ubos.mobile

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Locks what the app keeps in files (leads, calls, menu) with AES-256-GCM, so a copy taken off the phone is unreadable.
 * Pure, so it can be tested; Store holds the key, itself locked with a key that never leaves the Android Keystore.
 */
object Vault {
    private val MARK = byteArrayOf('U'.code.toByte(), 'B'.code.toByte(), 1)

    fun newKey(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }

    fun seal(text: String, key: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        return MARK + iv + c.doFinal(text.toByteArray())
    }

    /** The text, or null when the file was changed or belongs to another key. Files from before this version are plain JSON. */
    fun open(data: ByteArray, key: ByteArray): String? {
        if (data.isEmpty()) return null
        if (data[0] == '{'.code.toByte() || data[0] == '['.code.toByte()) return String(data)
        if (data.size < MARK.size + 28 || !data.copyOf(MARK.size).contentEquals(MARK)) return null
        return try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, data, MARK.size, 12))
            String(c.doFinal(data, MARK.size + 12, data.size - MARK.size - 12))
        } catch (_: Exception) { null }
    }
}
