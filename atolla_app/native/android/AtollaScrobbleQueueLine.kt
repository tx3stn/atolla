package atolla.native.android

object AtollaScrobbleQueueLine {
	fun format(playedAtMs: Long, playedMs: Long, details: String): String {
		return "{\"playedAtMs\":$playedAtMs,\"playedMs\":$playedMs,\"details\":$details}\n"
	}

	fun remove(lines: List<String>, line: String): List<String> {
		val index = lines.indexOf(line)
		if (index == -1) return lines
		return lines.filterIndexed { lineIndex, _ -> lineIndex != index }
	}
}
