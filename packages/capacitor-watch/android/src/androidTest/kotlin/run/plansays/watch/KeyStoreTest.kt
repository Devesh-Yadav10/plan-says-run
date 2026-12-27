package run.plansays.watch

import android.content.Context
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.util.Base64
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.security.InvalidKeyException
import java.security.Key
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.IllegalBlockSizeException
import java.security.KeyStore as AndroidKeystore

@RunWith(AndroidJUnit4::class)
class KeyStoreTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val preferences = context.getSharedPreferences("plansays.keys", Context.MODE_PRIVATE)
    private val keystore = AndroidKeystore.getInstance("AndroidKeyStore").apply { load(null) }
    private val server get() = KeyStore(context, "server")
    private val intervals get() = KeyStore(context, "intervals")

    @Before
    @After
    fun empty() {
        server.delete()
        intervals.delete()
    }

    private fun stored(name: String) = preferences.getString(name, null)

    @Test
    fun givesBackTheKeyThatWasSet() {
        server.set("key-one ő")
        assertEquals("key-one ő", server.get())
    }

    @Test
    fun keepsTheLatestKey() {
        server.set("key-one")
        server.set("key-two")
        assertEquals("key-two", server.get())
    }

    @Test
    fun hasNoKeyBeforeOneIsSetAndAfterItIsDeleted() {
        assertNull(server.get())
        server.set("key-one")
        server.delete()
        assertNull(server.get())
        assertNull(stored("server"))
        assertFalse(keystore.containsAlias("run.plansays.server"))
        server.delete()
    }

    @Test
    fun theServerAndIntervalsHaveKeysOfTheirOwn() {
        server.set("for-server")
        assertNull(intervals.get())
        intervals.set("for-intervals")
        assertEquals("for-server", server.get())
        server.delete()
        assertEquals("for-intervals", intervals.get())
    }

    @Test
    fun storesNothingReadable() {
        server.set("key-one")
        val stored = stored("server")!!
        val bytes = String(Base64.decode(stored, Base64.NO_WRAP), Charsets.ISO_8859_1)
        assertFalse(stored.contains("key-one"))
        assertFalse(bytes.contains("key-one"))
        assertNull(keystore.getKey("run.plansays.server", null).encoded)
    }

    @Test
    fun encryptsTheSameKeyDifferentlyEachTime() {
        server.set("key-one")
        val first = stored("server")
        server.set("key-one")
        assertNotEquals(first, stored("server"))
    }

    @Test
    fun aValueWhoseKeystoreKeyIsGoneCountsAsNoKey() {
        server.set("key-one")
        keystore.deleteEntry("run.plansays.server")
        assertNull(server.get())
        server.set("key-two")
        assertEquals("key-two", server.get())
    }

    @Test
    fun aValueFromBeforeTheKeystoreKeyWasMadeAnewCountsAsNoKey() {
        server.set("key-one")
        val old = stored("server")
        server.delete()
        server.set("key-two")
        preferences.edit().putString("server", old).commit()
        assertNull(server.get())
    }

    @Test
    fun aValueItCannotReadIsAnError() {
        server.set("key-one")
        for (broken in listOf("not base64", "AAAA")) {
            preferences.edit().putString("server", broken).commit()
            assertThrows(IllegalArgumentException::class.java) { server.get() }
        }
    }

    private val notReadNow = UnrecoverableKeyException().apply { initCause(IOException()) }

    private fun serverThatFails(error: UnrecoverableKeyException) = object : KeyStore(context, "server") {
        override fun storedKey(): Key? = throw error
    }

    @Test
    fun aKeystoreThatFailsForAReasonIsAnErrorAndLosesNothing() {
        server.set("key-one")
        assertThrows(UnrecoverableKeyException::class.java) { serverThatFails(notReadNow).get() }
        assertEquals("key-one", server.get())
        assertNull(serverThatFails(UnrecoverableKeyException()).get())
    }

    @Test
    fun aNewKeyCanBeSetWhenTheKeystoreCannotGiveTheOldOne() {
        for (error in listOf(notReadNow, UnrecoverableKeyException())) {
            server.set("key-one")
            serverThatFails(error).set("key-two")
            assertEquals("key-two", server.get())
        }
    }

    @Test
    fun knowsWhichErrorsMeanThatTheKeystoreKeyIsGone() {
        assertTrue(isKeyGone(KeyPermanentlyInvalidatedException()))
        assertTrue(isKeyGone(UnrecoverableKeyException()))
        assertFalse(isKeyGone(notReadNow))
        assertTrue(isKeyGone(AEADBadTagException()))
        assertFalse(isKeyGone(InvalidKeyException()))
        assertFalse(isKeyGone(IllegalBlockSizeException()))
    }
}
