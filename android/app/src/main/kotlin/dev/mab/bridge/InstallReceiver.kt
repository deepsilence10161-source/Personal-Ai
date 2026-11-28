package dev.mab.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.util.Log

/**
 * PackageInstaller session का परिणाम接收 करता है।
 * install-apk op commit के बाद इसी receiver को broadcast जाता है।
 * परिणाम status log में लिखा जाता है; agent को mab_install_apk response मिलता है।
 */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1)
        val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        val legacy = intent.getStringExtra(PackageInstaller.EXTRA_LEGACY_STATUS_MESSAGE)
        val result = when (status) {
            PackageInstaller.STATUS_SUCCESS -> "installed"
            PackageInstaller.STATUS_FAILURE -> "failed"
            PackageInstaller.STATUS_FAILURE_ABORTED -> "aborted"
            PackageInstaller.STATUS_PENDING_USER_ACTION -> "pending_user"
            else -> "status_$status"
        }
        Log.i("MAB_INSTALL", "install result=$result status=$status msg=$msg legacy=$legacy")
    }
}
