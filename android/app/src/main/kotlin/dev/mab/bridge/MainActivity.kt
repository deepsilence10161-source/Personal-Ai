package dev.mab.bridge

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : Activity() {
    private lateinit var tvLog: TextView
    private lateinit var tvStatus: TextView
    private val RC_CAPTURE = 4201
    private val logLines = ArrayDeque<String>()
    private val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        SettingsRepository.init(applicationContext)
        tvStatus = findViewById(R.id.tvStatus)
        tvLog = findViewById(R.id.tvLog)
        val etServer = findViewById<EditText>(R.id.etServer)
        val etToken = findViewById<EditText>(R.id.etToken)
        etServer.setText(SettingsRepository.serverUrl() ?: "ws://127.0.0.1:8917")
        if (SettingsRepository.appToken() != null) {
            etToken.hint = "टोकन पहले से सहेजा है ✓ (खाली छोड़ें तो वही उपयोग होगा)"
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != 0
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100)
        }
        if (Build.VERSION.SDK_INT >= 33) {
            val needed = listOf(
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO
            ).filter { checkSelfPermission(it) != 0 }
            if (needed.isNotEmpty()) requestPermissions(needed.toTypedArray(), 101)
        }
        findViewById<Button>(R.id.btnConnect).setOnClickListener { onConnect(etServer, etToken) }
        findViewById<Button>(R.id.btnA11y).setOnClickListener {
            startActivity(Intent("android.settings.ACCESSIBILITY_SETTINGS"))
        }
        findViewById<Button>(R.id.btnCapture).setOnClickListener {
            startSvc()
            val mgr = getSystemService(MediaProjectionManager::class.java)
            startActivityForResult(mgr.createScreenCaptureIntent(), RC_CAPTURE)
        }
        findViewById<Button>(R.id.btnPanic).setOnClickListener {
            startSvc()
            startService(Intent(this, NodeBridgeService::class.java).setAction(NodeBridgeService.ACTION_PANIC))
            Status.post(getString(R.string.status_panic))
        }
        findViewById<Button>(R.id.btnResume).setOnClickListener {
            startSvc()
            startService(Intent(this, NodeBridgeService::class.java).setAction(NodeBridgeService.ACTION_RESUME))
        }
        findViewById<Button>(R.id.btnTest).setOnClickListener {
            if (NodeBridgeService.getInstance()?.sendTestPing() != true) {
                toast(getString(R.string.warn_service_off))
            }
        }
        findViewById<Button>(R.id.btnBattery).setOnClickListener {
            try {
                startActivity(
                    Intent("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS")
                        .setData(Uri.parse("package:$packageName"))
                )
            } catch (_: Exception) {
                try {
                    startActivity(Intent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS"))
                } catch (e: Exception) {
                    toast("सेटिंग नहीं खुली: ${e.message}")
                }
            }
        }
        Status.setListener { s ->
            runOnUiThread {
                tvStatus.text = s
                val line = "[${fmt.format(Date())}] $s"
                logLines.addFirst(line)
                while (logLines.size > 40) logLines.removeLast()
                tvLog.text = logLines.joinToString("\n")
            }
        }
        tvStatus.setText(R.string.status_idle)
    }

    private fun onConnect(etServer: EditText, etToken: EditText) {
        val url = etServer.text.toString().trim()
        val tokenInput = etToken.text.toString().trim()
        if (!url.startsWith("wss://") &&
            !url.startsWith("ws://127.0.0.1") &&
            !url.startsWith("ws://localhost")
        ) {
            toast(getString(R.string.warn_local_only))
            return
        }
        var token = SettingsRepository.appToken()
        if (tokenInput.isNotEmpty()) {
            token = tokenInput
        } else if (token != null) {
            toast("पुराना सहेजा टोकन उपयोग हुआ ✓")
        } else {
            toast(getString(R.string.warn_bad_token))
            return
        }
        if (token.length < 16) {
            toast(getString(R.string.warn_bad_token))
            return
        }
        SettingsRepository.setServerUrl(url)
        if (tokenInput.isNotEmpty() && !SettingsRepository.setAppToken(tokenInput)) {
            toast(getString(R.string.keystore_error))
            return
        }
        etToken.text.clear()
        try {
            startSvc()
            Status.post(getString(R.string.status_connecting))
            toast(getString(R.string.toast_saved))
        } catch (e: Exception) {
            Status.post("सेवा-प्रारंभ त्रुटि: ${e.message}")
            toast("सेवा शुरू नहीं हुई: ${e.message}")
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != RC_CAPTURE) return
        if (resultCode == RESULT_OK && data != null) {
            NodeBridgeService.getInstance()?.let {
                it.upgradeToProjectionType()
                finishCaptureGrant(resultCode, data)
                return
            }
            startSvc()
            Handler(Looper.getMainLooper()).postDelayed({
                NodeBridgeService.getInstance()?.upgradeToProjectionType()
                finishCaptureGrant(resultCode, data)
            }, 300)
            return
        }
        toast(getString(R.string.toast_capture_denied))
    }

    private fun finishCaptureGrant(resultCode: Int, data: Intent) {
        if (ScreenCapture.onGrant(resultCode, data, applicationContext)) {
            NodeBridgeService.getInstance()?.upgradeToProjectionType()
            toast(getString(R.string.toast_capture_ok))
            return
        }
        val err = ScreenCapture.getLastError().ifBlank { "अज्ञात त्रुटि" }
        Status.post("कैप्चर विफल: $err")
        toast("स्क्रीन कैप्चर शुरू नहीं हो सका — $err")
    }

    override fun onDestroy() {
        Status.setListener(null)
        super.onDestroy()
    }

    private fun startSvc() {
        startForegroundService(Intent(this, NodeBridgeService::class.java))
    }

    private fun toast(s: String) {
        Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
    }
}
