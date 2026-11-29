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
    private const val KEY_CHANNEL = "relay_channel"
    private const val KEY_V2_MIGRATED = "v2_cloud_migrated"
    private const val KEY_AGENT_PAUSED = "agent_paused"
    private const val KEY_USER_PANIC = "user_panic"
    private const val KEY_APPLIED_SEQ = "applied_seq"
    private const val MASTER_ALIAS = "mab_master"
    private const val PREF = "mab"

    @Volatile
    private var prefs: SharedPreferences? = null
    @Volatile
    private var master: SecretKey? = null

    fun init(ctx: Context) {
        if (prefs == null) {
            val storageCtx = try {
                if (ctx.isDeviceProtectedStorage) ctx else ctx.applicationContext ?: ctx
            } catch (_: Exception) {
                ctx
            }
            prefs = storageCtx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        }
        if (master == null) {
            master = getOrCreateMaster()
        }
        ensureV2CloudDefaults()
    }

    private fun ensureV2CloudDefaults() {
        val p = prefs ?: return
        val migrated = p.getBoolean(KEY_V2_MIGRATED, false)
        val curUrl = p.getString(KEY_SERVER, null)
        if (!migrated || curUrl.isNullOrBlank() ||
            curUrl.contains("127.0.0.1") ||
            curUrl.contains("localhost") ||
            curUrl.contains("trycloudflare.com")
        ) {
            p.edit()
                .putString(KEY_SERVER, CloudDefaults.HUB_URL)
                .putString(KEY_CHANNEL, CloudDefaults.DEFAULT_CHANNEL)
                .putBoolean(KEY_V2_MIGRATED, true)
                .apply()
            if (!migrated) {
                saveSecret(KEY_TOKEN, CloudDefaults.initialToken())
            }
        }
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
        val p = prefs ?: return false
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, m)
            val iv = cipher.iv
            val enc = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            val combined = iv + enc
            p.edit()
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

    fun serverUrl(): String = prefs?.getString(KEY_SERVER, null)?.ifBlank { null } ?: CloudDefaults.HUB_URL

    fun setServerUrl(v: String) {
        prefs?.edit()?.putString(KEY_SERVER, v.trim())?.apply()
    }

    fun appToken(): String = loadSecret(KEY_TOKEN)?.ifBlank { null } ?: CloudDefaults.initialToken()

    fun setAppToken(v: String): Boolean = saveSecret(KEY_TOKEN, v.trim())

    fun channelName(): String =
        prefs?.getString(KEY_CHANNEL, null)?.ifBlank { null } ?: CloudDefaults.DEFAULT_CHANNEL

    fun setChannelName(v: String) {
        prefs?.edit()?.putString(KEY_CHANNEL, v.trim())?.apply()
    }

    fun isAgentPaused(): Boolean = prefs?.getBoolean(KEY_AGENT_PAUSED, false) ?: false
    fun setAgentPaused(v: Boolean) {
        prefs?.edit()?.putBoolean(KEY_AGENT_PAUSED, v)?.apply()
    }

    fun isUserPanic(): Boolean = prefs?.getBoolean(KEY_USER_PANIC, false) ?: false
    fun setUserPanic(v: Boolean) {
        prefs?.edit()?.putBoolean(KEY_USER_PANIC, v)?.apply()
    }

    fun appliedSeq(): Long = prefs?.getLong(KEY_APPLIED_SEQ, 0L) ?: 0L
    fun setAppliedSeq(v: Long) {
        prefs?.edit()?.putLong(KEY_APPLIED_SEQ, v)?.apply()
    }
}
