package dev.mab.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.util.Log

/**
 * PackageInstaller सत्र का परिणाम संभालता है।
 * यदि किसी तीसरे-पक्ष या प्रथम इंस्टॉल पर Android उपयोगकर्ता-पुष्टि (STATUS_PENDING_USER_ACTION) माँगे,
 * तो EXTRA_INTENT को स्वतः foreground में खोल देता है।
 */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)
        val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        val pkg = intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME) ?: ""

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirmIntent: Intent? = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    try {
                        confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        ctx.startActivity(confirmIntent)
                        Status.post("इंस्टॉल पुष्टि संवाद खोला गया ($pkg)")
                    } catch (e: Exception) {
                        Status.post("इंस्टॉल संवाद त्रुटि: ${e.message}")
                    }
                } else {
                    Status.post("इंस्टॉल हेतु उपयोगकर्ता पुष्टि आवश्यक ($pkg)")
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                Status.post("✓ APK सफलतापूर्वक इंस्टॉल हुआ ($pkg)")
            }
            else -> {
                Status.post("इंस्टॉल विफल ($status): $msg")
            }
        }
        Log.i("MAB_INSTALL", "pkg=$pkg status=$status msg=$msg")
    }
}
