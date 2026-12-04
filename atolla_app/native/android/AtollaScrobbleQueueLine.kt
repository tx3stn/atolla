package atolla.native.android

data class AtollaPendingScrobble(val trackId: String, val playedAtMs: Long, val playedMs: Long)

object AtollaScrobbleQueueLine {
	fun format(play: AtollaPendingScrobble): String {
		return "${play.trackId}\t${play.playedAtMs}\t${play.playedMs}\n"
	}

	fun parse(line: String): AtollaPendingScrobble? {
		val fields = line.split('\t')
		val trackId = fields[0]
		if (trackId.isEmpty()) return null
		val playedAtMs = fields.getOrNull(1)?.toLongOrNull() ?: return null
		val playedMs = fields.getOrNull(2)?.toLongOrNull() ?: 0L
		return AtollaPendingScrobble(trackId, playedAtMs, playedMs)
	}
}
