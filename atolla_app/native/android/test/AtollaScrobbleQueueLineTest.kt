package atolla.native.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AtollaScrobbleQueueLineTest {

	@Test
	fun `writes the track id, the time the play counted and the played time`() {
		assertEquals(
			"3a0a610516f1412d9e1b64ffe23ceedf\t1765000000000\t184000\n",
			AtollaScrobbleQueueLine.format(AtollaPendingScrobble("3a0a610516f1412d9e1b64ffe23ceedf", 1765000000000L, 184000L)),
		)
	}

	@Test
	fun `reads back a line it wrote`() {
		val play = AtollaPendingScrobble("3a0a610516f1412d9e1b64ffe23ceedf", 1765000000000L, 184000L)

		assertEquals(play, AtollaScrobbleQueueLine.parse(AtollaScrobbleQueueLine.format(play).trimEnd('\n')))
	}

	@Test
	fun `reads a line queued before the played time was recorded as no played time`() {
		assertEquals(
			AtollaPendingScrobble("3a0a610516f1412d9e1b64ffe23ceedf", 1765000000000L, 0L),
			AtollaScrobbleQueueLine.parse("3a0a610516f1412d9e1b64ffe23ceedf\t1765000000000"),
		)
	}

	@Test
	fun `skips a line without a track id`() {
		assertNull(AtollaScrobbleQueueLine.parse("\t1765000000000\t184000"))
	}

	@Test
	fun `skips a line without a time`() {
		assertNull(AtollaScrobbleQueueLine.parse("3a0a610516f1412d9e1b64ffe23ceedf"))
		assertNull(AtollaScrobbleQueueLine.parse("3a0a610516f1412d9e1b64ffe23ceedf\tnot-a-time"))
	}
}
