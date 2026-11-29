package dev.mab.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * रीबूट (BOOT_COMPLETED / LOCKED_BOOT_COMPLETED) तथा साइलेंट सेल्फ़-अपडेट (MY_PACKAGE_REPLACED)
 * के तुरंत बाद MAB क्लाउड रिले सेवा को स्वतः चालू करता है — बिना किसी मानवीय हस्तक्षेप के।
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val act = intent.action ?: return
        if (act != Intent.ACTION_BOOT_COMPLETED &&
            act != Intent.ACTION_LOCKED_BOOT_COMPLETED &&
            act != Intent.ACTION_MY_PACKAGE_REPLACED
        ) return
        try {
            SettingsRepository.init(context.applicationContext)
            context.startForegroundService(
                Intent(context, NodeBridgeService::class.java).putExtra("trigger", act)
            )
            Status.post("स्वतः प्रारंभ ($act) ✓")
        } catch (e: Exception) {
            Status.post("Boot/Update start: ${e.message}")
        }
    }
}
