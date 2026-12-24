package app.ubos.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RecordingsTest {
    private val t = 1_700_000_000_000L
    private val lead = Recordings.Call("9876543210", t, 60)
    private val personal = Recordings.Call("9000000001", t + 90_000, 40) // starts half a minute after the lead's call

    @Test fun fileSavedAtTheEndBelongsToTheCall() = assertEquals(lead, Recordings.owner("rec_001.m4a", t + 75_000, listOf(lead, personal)))
    @Test fun personalCallKeepsItsRecording() = assertEquals(personal, Recordings.owner("rec_002.m4a", t + 135_000, listOf(lead, personal)))
    @Test fun numberInTheNameDecides() = assertEquals(lead, Recordings.owner("Call_+919876543210_231115.mp3", t + 132_000, listOf(lead, personal)))
    @Test fun otherSoundsBelongToNoCall() {
        assertNull(Recordings.owner("song.mp3", t - 3_600_000, listOf(lead, personal)))
        assertNull(Recordings.owner("song.mp3", t + 30_000, listOf(lead)))
        assertNull(Recordings.owner("9876543210.mp3", t + 600_000, listOf(lead)))
    }
    @Test fun unansweredCallsHaveNone() = assertNull(Recordings.owner("rec.m4a", t + 5_000, listOf(lead.copy(talkSec = 0))))
    @Test fun knowsSoundFiles() {
        assertEquals("audio/mp4", Recordings.type("a.M4A", "application/octet-stream"))
        assertEquals("audio/3gpp", Recordings.type("a.3gp", "video/3gpp"))
        assertEquals("audio/amr", Recordings.type("a", "audio/AMR"))
        assertNull(Recordings.type("photo.jpg", "image/jpeg"))
    }
    @Test fun namesTheFolder() {
        assertEquals("Recordings/Call", Recordings.folderName("primary:Recordings/Call"))
        assertEquals("Phone storage", Recordings.folderName("primary:"))
    }
}
