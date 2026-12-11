package com.tx3stn.atolla

import android.util.Log
import atolla.native.android.AtollaScrobbleQueueLine
import java.io.File

// Durable, kill-safe pending-scrobble queue. The audio engine appends one line the instant the
// shared Zig accrual machine (or a natural track end) decides a track has been played; the entry
// survives backgrounding and process death because it lives in the app files dir (unlike the
// in-memory playback event queue). JS reads the lines, delivers each play, and acks it by its line.
// Native never parses a line: it wraps the details JSON that JS sent in the queue window.
object AtollaScrobbleQueue {
	private const val tag = "AtollaScrobbleQueue"
	private const val fileName = "pending_scrobbles.log"
	private val lock = Any()

	fun append(details: String, playedAtMs: Long, playedMs: Long) {
		synchronized(lock) {
			val file = resolveFile() ?: return
			try {
				file.appendText(AtollaScrobbleQueueLine.format(playedAtMs, playedMs, details))
			} catch (error: Throwable) {
				Log.e(tag, "Failed to append pending scrobble", error)
			}
		}
	}

	fun readPending(): String {
		synchronized(lock) {
			val file = resolveFile() ?: return ""
			if (!file.exists()) return ""
			return try {
				file.readText()
			} catch (error: Throwable) {
				Log.e(tag, "Failed to read pending scrobbles", error)
				""
			}
		}
	}

	fun ack(line: String) {
		synchronized(lock) {
			val file = resolveFile() ?: return
			if (!file.exists()) return
			try {
				val remaining = AtollaScrobbleQueueLine.remove(file.readLines(), line)
				if (remaining.isEmpty()) {
					file.delete()
				} else {
					file.writeText(remaining.joinToString("") { "$it\n" })
				}
			} catch (error: Throwable) {
				Log.e(tag, "Failed to ack pending scrobble", error)
			}
		}
	}

	private fun resolveFile(): File? {
		val dir = resolveAppFilesDir() ?: return null
		return File(dir, fileName)
	}

	private fun resolveAppFilesDir(): File? {
		return try {
			val activityThreadClass = Class.forName("android.app.ActivityThread")
			val currentApplication = activityThreadClass.getMethod("currentApplication").invoke(null)
			val app = currentApplication as? android.app.Application ?: return null
			app.filesDir
		} catch (error: Throwable) {
			Log.e(tag, "Unable to resolve application files directory", error)
			null
		}
	}
}
