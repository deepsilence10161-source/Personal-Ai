package dev.mab.bridge

import android.util.Log

typealias StatusListener = (String) -> Unit

object Status {
    @Volatile
    private var listener: StatusListener? = null

    fun setListener(l: StatusListener?) {
        listener = l
    }

    fun post(s: String) {
        Log.i("MAB", s)
        listener?.invoke(s)
    }
}
