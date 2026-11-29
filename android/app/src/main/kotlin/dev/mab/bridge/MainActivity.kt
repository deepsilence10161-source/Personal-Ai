package dev.mab.bridge

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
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
    private lateinit var tvChecklist: TextView
    private val RC_CAPTURE = 4201
    private val logLines = ArrayDeque<String>()
    private val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)
    private val uiHandler = Handler(Looper.getMainLooper())

    /** Requested by the `capture-enable` hub op — launch consent on next resume. */
    @Volatile
    var pendingCapture = false
        private set

    fun launchCapture(): Boolean {
        return try {
            val mgr = getSystemService(MediaProjectionManager::class.java)
            startActivityForResult(mgr.createScreenCaptureIntent(), RC_CAPTURE)
            true
        } catch (e: Exception) {
            toast("MediaProjection उपलब्ध नहीं: ${e.message}")
            false
        }
    }

    companion object {
        @Volatile private var instance: MainActivity? = null
        fun current(): MainActivity? = instance
        fun requestCapture() {
            val a = instance
            if (a != null && !a.isFinishing) {
                a.launchCapture()
            } else {
                instance?.pendingCapture = true
            }
        }
    }

    private val checklistRefresher = object : Runnable {
        override fun run() {
            refreshChecklist()
            uiHandler.postDelayed(this, 2500L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        instance = this
        SettingsRepository.init(applicationContext)

        tvStatus = findViewById(R.id.tvStatus)
        tvChecklist = findViewById(R.id.tvChecklist)
        tvLog = findViewById(R.id.tvLog)

        val etServer = findViewById<EditText>(R.id.etServer)
        val etToken = findViewById<EditText>(R.id.etToken)
        etServer.setText(SettingsRepository.serverUrl())
        etToken.hint = getString(R.string.hint_token)

        requestRuntimePermissionsIfNeeded()

        findViewById<Button>(R.id.btnConnect).setOnClickListener { onConnect(etServer, etToken) }
        findViewById<Button>(R.id.btnA11y).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        findViewById<Button>(R.id.btnInstallPerm).setOnClickListener {
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    )
                )
            } catch (e: Exception) {
                toast("सेटिंग नहीं खुली: ${e.message}")
            }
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
            startSvc()
            if (NodeBridgeService.getInstance()?.sendTestPing() == true) {
                toast("क्लाउड पिंग व सिंक भेजा गया ✓")
            } else {
                toast(getString(R.string.warn_service_off))
            }
        }
        findViewById<Button>(R.id.btnBattery).setOnClickListener {
            try {
                startActivity(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                        .setData(Uri.parse("package:$packageName"))
                )
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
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
                refreshChecklist()
            }
        }

        // शून्य-Termux स्वतः प्रारंभ: ऐप खुलते ही क्लाउड रिले अपने-आप जुड़ जाता है!
        try {
            startSvc()
            tvStatus.text = if (NodeBridgeService.getInstance()?.isWsConnected() == true) {
                getString(R.string.status_connected)
            } else {
                getString(R.string.status_connecting)
            }
        } catch (e: Exception) {
            tvStatus.text = "सेवा प्रारंभ त्रुटि: ${e.message}"
        }
        refreshChecklist()
    }

    override fun onResume() {
        super.onResume()
        refreshChecklist()
        uiHandler.removeCallbacks(checklistRefresher)
        uiHandler.postDelayed(checklistRefresher, 2000L)
        NodeBridgeService.getInstance()?.syncWithHubAsync()
        if (pendingCapture) {
            pendingCapture = false
            launchCapture()
        }
    }

    override fun onPause() {
        uiHandler.removeCallbacks(checklistRefresher)
        super.onPause()
    }

    private fun refreshChecklist() {
        val a11yOk = A11y.service != null
        val installOk = packageManager.canRequestPackageInstalls()
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val battOk = pm?.isIgnoringBatteryOptimizations(packageName) == true
        val wsOk = NodeBridgeService.getInstance()?.isWsConnected() == true
        val pInfo = try { packageManager.getPackageInfo(packageName, 0) } catch (_: Exception) { null }

        val lines = listOf(
            (if (wsOk) "✓ क्लाउड रिले: जुड़ा है (शून्य-Termux)" else "⏳ क्लाउड रिले: जुड़ रहे हैं…"),
            (if (a11yOk) "✓ Accessibility: चालू (स्क्रीन व स्पर्श तैयार)" else "⚠ Accessibility: बंद (नीचे बटन दबाकर चालू करें)"),
            (if (installOk) "✓ ऑटो-अपडेट व APK इंस्टॉल: चालू" else "⚠ ऑटो-अपडेट अनुमति: बंद ('ऑटो-अपडेट अनुमति' दबाएँ)"),
            (if (battOk) "✓ बैटरी-छूट (24×7 बैकग्राउंड): चालू" else "⚠ बैटरी-छूट: बंद ('बैटरी-छूट' दबाएँ)"),
            "संस्करण: v${pInfo?.versionName ?: "2.0.0"}"
        )
        tvChecklist.text = lines.joinToString("\n")
    }

    private fun requestRuntimePermissionsIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            val needed = mutableListOf<String>()
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != 0) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) != 0) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES)
            }
            if (checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) != 0) {
                needed.add(Manifest.permission.READ_MEDIA_VIDEO)
            }
            if (checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) != 0) {
                needed.add(Manifest.permission.READ_MEDIA_AUDIO)
            }
            if (needed.isNotEmpty()) {
                requestPermissions(needed.toTypedArray(), 101)
            }
        }
    }

    private fun onConnect(etServer: EditText, etToken: EditText) {
        val url = etServer.text.toString().trim().ifEmpty { CloudDefaults.HUB_URL }
        val tokenInput = etToken.text.toString().trim()
        if (!url.startsWith("https://") && !url.startsWith("wss://")) {
            toast(getString(R.string.warn_local_only))
            return
        }
        if (tokenInput.isNotEmpty()) {
            if (tokenInput.length < 16) {
                toast(getString(R.string.warn_bad_token))
                return
            }
            if (!SettingsRepository.setAppToken(tokenInput)) {
                toast(getString(R.string.keystore_error))
                return
            }
            etToken.text.clear()
        }
        SettingsRepository.setServerUrl(url)
        try {
            startSvc()
            startService(Intent(this, NodeBridgeService::class.java).setAction(NodeBridgeService.ACTION_RECONNECT))
            toast(getString(R.string.toast_saved))
        } catch (e: Exception) {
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
            uiHandler.postDelayed({
                NodeBridgeService.getInstance()?.upgradeToProjectionType()
                finishCaptureGrant(resultCode, data)
            }, 300)
            return
        }
        toast(getString(R.string.toast_capture_denied))
    }

    private fun finishCaptureGrant(resultCode: Int, data: Intent) {
        // Persistent MediaProjection service owns the session (fast screenshots)
        val svcIntent = Intent(this, MediaProjectionService::class.java)
            .setAction(MediaProjectionService.ACTION_START)
            .putExtra(MediaProjectionService.EXTRA_RESULT_CODE, resultCode)
            .putExtra(MediaProjectionService.EXTRA_DATA, data)
        try {
            startService(svcIntent)
            toast(getString(R.string.toast_capture_ok))
        } catch (e: Exception) {
            Status.post("MediaProjection सेवा शुरू न हो सकी: ${e.message}")
        }
    }

    override fun onDestroy() {
        uiHandler.removeCallbacks(checklistRefresher)
        Status.setListener(null)
        instance = null
        super.onDestroy()
    }

    private fun startSvc() {
        startForegroundService(Intent(this, NodeBridgeService::class.java))
    }

    private fun toast(s: String) {
        Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
    }
}
