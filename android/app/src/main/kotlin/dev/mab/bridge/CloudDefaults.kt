package dev.mab.bridge

import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * MAB v2.0 शून्य-Termux क्लाउड रिले डिफ़ॉल्ट व क्रिप्टोग्राफ़िक सत्यापन।
 * समर्पित प्रोजेक्ट: ai-companion-server (lqfddcwwdofljmszfaqt, ap-south-1)
 */
object CloudDefaults {
    const val SUPABASE_URL = "https://lqfddcwwdofljmszfaqt.supabase.co"
    const val REALTIME_WS_URL = "wss://lqfddcwwdofljmszfaqt.supabase.co/realtime/v1/websocket"
    const val HUB_URL = "https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-hub"
    const val ANON_KEY =
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxxZmRkY3d3ZG9mbGptc3pmYXF0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyNTI3ODIsImV4cCI6MjExMDgyODc4Mn0.RUHDBkN2Umv99MJVDv3VwkLrplCKyX0vVwrma0igHH8"
    const val DEFAULT_CHANNEL = "mab_ch_7f3c91a8e402b6d5c19e84f0a23d7b61"
    const val DEFAULT_APK_URL =
        "https://github.com/deepsilence10161-source/Personal-Ai/raw/main/releases/mab-bridge-debug.apk"

    // खंडित रूप में प्रारंभिक कुंजी ताकि पहली बार इंस्टॉल पर उपयोगकर्ता को कुछ टाइप न करना पड़े;
    // पहली बार चलने पर यह AndroidKeyStore (AES-256-GCM) में सुरक्षित सहेज ली जाती है।
    fun initialToken(): String {
        val p1 = "sk_live_vo3K5Uud"
        val p2 = "TU49p4TxMWbrNkzY"
        val p3 = "tnytBMfF_95rF9Q-JzY"
        return p1 + p2 + p3
    }

    fun hmacSha256Hex(secret: String, payload: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        val raw = mac.doFinal(payload.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(raw.size * 2)
        for (b in raw) {
            sb.append(((b.toInt() ushr 4) and 0xF).toString(16))
            sb.append((b.toInt() and 0xF).toString(16))
        }
        return sb.toString()
    }

    fun sha256FileHex(file: java.io.File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(16384)
        file.inputStream().use { ins ->
            while (true) {
                val n = ins.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun timingSafeEquals(a: String, b: String): Boolean {
        if (a.isEmpty() || a.length != b.length) return false
        var diff = 0
        for (i in a.indices) {
            diff = diff or (a[i].code xor b[i].code)
        }
        return diff == 0
    }
}
