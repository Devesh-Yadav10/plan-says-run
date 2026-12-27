package run.plansays.watch

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.Key
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import java.security.KeyStore as AndroidKeystore

private const val KEYSTORE = "AndroidKeyStore"
private const val IV_BYTES = 12
private const val TAG_BITS = 128

// A key for a service, stored encrypted with a key that never leaves the Android Keystore. Open for the
// tests, which can't make the Keystore fail
internal open class KeyStore(context: Context, private val name: String) {
    private val preferences = context.getSharedPreferences("plansays.keys", Context.MODE_PRIVATE)
    private val alias = "run.plansays.$name"
    private val keystore = AndroidKeystore.getInstance(KEYSTORE).apply { load(null) }

    protected open fun storedKey(): Key? = keystore.getKey(alias, null)

    fun get(): String? {
        val stored = preferences.getString(name, null) ?: return null
        val bytes = Base64.decode(stored, Base64.NO_WRAP)
        return try {
            val key = storedKey() ?: return null
            val cipher = newCipher()
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
            String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
        } catch (e: GeneralSecurityException) {
            if (isKeyGone(e)) null else throw e
        }
    }

    fun set(key: String) {
        val cipher = newCipher()
        try {
            cipher.init(Cipher.ENCRYPT_MODE, storedKey() ?: newKey())
        } catch (e: GeneralSecurityException) {
            // The old value is replaced, so its key may go for whatever reason it can't be read
            if (e !is UnrecoverableKeyException && e !is KeyPermanentlyInvalidatedException) throw e
            cipher.init(Cipher.ENCRYPT_MODE, newKey())
        }
        // The Keystore makes a new IV each time
        val bytes = cipher.iv + cipher.doFinal(key.toByteArray())
        save(Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    // Succeeds when there is no key
    fun delete() {
        save(null)
        keystore.deleteEntry(alias)
    }

    private fun save(value: String?) {
        if (!preferences.edit().putString(name, value).commit()) throw IOException("Could not save")
    }

    private fun newCipher() = Cipher.getInstance("AES/GCM/NoPadding")

    // Takes the place of an older one
    private fun newKey(): Key {
        val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        val spec = KeyGenParameterSpec.Builder(alias, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
            .apply { init(spec) }
            .generateKey()
    }
}

// Whether what was encrypted can never be read again, as opposed to not now
internal fun isKeyGone(e: GeneralSecurityException): Boolean = when (e) {
    is KeyPermanentlyInvalidatedException -> true
    // From Android 11 this is how getKey reports an invalidated key. Any other trouble of the Keystore
    // is its cause
    is UnrecoverableKeyException -> e.cause == null
    // The value is from before the Keystore key was made anew
    is AEADBadTagException -> true
    else -> false
}
