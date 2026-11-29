package dev.mab.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

/**
 * Tasker integration — Tasker "Send Intent" action से MAB Bridge operations trigger करता है।
 *
 * Tasker में यह sender configuration है:
 *  - Action: android.intent.action.SENDTO (या broadcast)
 *  - Action string: dev.mab.bridge.TASKER_COMMAND
 *  - Extras:
 *      - op: MAB operation name (जैसे "tap", "open-app", "screen")
 *      - args: JSON string of arguments (जैसे {"x":100,"y":200})
 *      - replyTo: optional — notification id to reply back (Tasker result)
 *
 * यह receiver OpExecutor་བརྒྱུད执行 करता है और result Status.post / Tasker reply intent से भेजता है।
 */
class TaskerReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != ACTION_TASKER_COMMAND) return

        val op = intent.getStringExtra(EXTRA_OP) ?: return
        val argsRaw = intent.getStringExtra(EXTRA_ARGS) ?: "{}"
        val replyTo = intent.getStringExtra(EXTRA_REPLY_TO)

        SettingsRepository.init(ctx.applicationContext)

        val args = try { JSONObject(argsRaw) } catch (_: Exception) { JSONObject() }

        val result = try {
            CommandExecutor.execute(ctx.applicationContext, op, args)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", JSONObject().put("code", "TASKER_ERROR").put("message", e.message ?: ""))
        }

        // Tasker result back via broadcast (if replyTo provided)
        if (!replyTo.isNullOrBlank()) {
            val replyIntent = Intent(ACTION_TASKER_RESULT).apply {
                putExtra(EXTRA_REPLY_TO, replyTo)
                putExtra(EXTRA_RESULT, result.toString())
                addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
            }
            ctx.sendBroadcast(replyIntent)
        }

        Status.post("Tasker command executed: $op")
    }

    companion object {
        const val ACTION_TASKER_COMMAND = "dev.mab.bridge.TASKER_COMMAND"
        const val ACTION_TASKER_RESULT = "dev.mab.bridge.TASKER_RESULT"
        const val EXTRA_OP = "op"
        const val EXTRA_ARGS = "args"
        const val EXTRA_REPLY_TO = "replyTo"
        const val EXTRA_RESULT = "result"
    }
}
