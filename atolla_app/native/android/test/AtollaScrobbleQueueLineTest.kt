package atolla.native.android

import org.junit.Assert.assertEquals
import org.junit.Test

class AtollaScrobbleQueueLineTest {

	@Test
	fun `wraps the details unchanged with the time the play counted and the played time`() {
		val details = """{"trackId":"3a0a610516f1412d9e1b64ffe23ceedf","trackName":"Say \"hi\"\tagain"}"""

		assertEquals(
			"""{"playedAtMs":1765000000000,"playedMs":184000,"details":$details}""" + "\n",
			AtollaScrobbleQueueLine.format(1765000000000L, 184000L, details),
		)
	}

	@Test
	fun `removes the acked line and keeps the others as they were`() {
		val first = """{"playedAtMs":1,"playedMs":1,"details":{"trackId":"a"}}"""
		val acked = """{"playedAtMs":2,"playedMs":2,"details":{"trackId":"b"}}"""
		val old = "c\t3\t3"

		assertEquals(listOf(first, old), AtollaScrobbleQueueLine.remove(listOf(first, acked, old), acked))
	}

	@Test
	fun `removes only one of two identical lines`() {
		val line = """{"playedAtMs":1,"playedMs":1,"details":{"trackId":"a"}}"""

		assertEquals(listOf(line), AtollaScrobbleQueueLine.remove(listOf(line, line), line))
	}

	@Test
	fun `keeps every line when none matches`() {
		val lines = listOf("a\t1\t1", "b\t2\t2")

		assertEquals(lines, AtollaScrobbleQueueLine.remove(lines, "c\t3\t3"))
	}
}
