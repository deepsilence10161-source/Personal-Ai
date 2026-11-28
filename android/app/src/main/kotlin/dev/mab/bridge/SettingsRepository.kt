package dev.mab.bridge

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object SettingsRepository {
    private const val KEY_SERVER = "server_url"
    private const val KEY_TOKEN = "app_token"
    private const val MASTER_ALIAS = "mab_master"
    private const val PREF = "mab"

    @Volatile
    private var prefs: SharedPreferences? = null
    @Volatile
    private var master: SecretKey? = null

    fun init(ctx: Context) {
        prefs = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        master = getOrCreateMaster()
    }

    private fun getOrCreateMaster(): SecretKey? {
        return try {
            val ks = KeyStore.getInstance("AndroidKeyStore")
            ks.load(null)
            val entry = ks.getEntry(MASTER_ALIAS, null) as? KeyStore.SecretKeyEntry
            val existing = entry?.secretKey
            if (existing != null) return existing
            val kg = KeyGenerator.getInstance("AES", "AndroidKeyStore")
            kg.init(
                KeyGenParameterSpec.Builder(
                    MASTER_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
            kg.generateKey()
        } catch (e: Exception) {
            Log.e("MAB", "Keystore init विफल: ${e.message}")
            null
        }
    }

    fun saveSecret(key: String, plain: String): Boolean {
        val m = master ?: return false
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, m)
            val iv = cipher.iv
            val enc = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            val combined = iv + enc
            prefs!!.edit()
                .putString(key, Base64.encodeToString(combined, Base64.NO_WRAP))
                .apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun loadSecret(key: String): String? {
        val p = prefs ?: return null
        val raw = p.getString(key, null) ?: return null
        val m = master ?: return null
        return try {
            val data = Base64.decode(raw, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, m, GCMParameterSpec(128, data.copyOfRange(0, 12)))
            String(cipher.doFinal(data.copyOfRange(12, data.size)), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    fun serverUrl(): String? = prefs?.getString(KEY_SERVER, null)

    fun setServerUrl(v: String) {
        prefs!!.edit().putString(KEY_SERVER, v).apply()
    }

    fun appToken(): String? = loadSecret(KEY_TOKEN)

    fun setAppToken(v: String): Boolean = saveSecret(KEY_TOKEN, v)
}
