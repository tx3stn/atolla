import { getLogger } from 'atolla_core/src/services/Logger';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type { PlayReport, PlayReportResult } from './Models';
import type { PlaybackReportingTransport } from './Transport';

const log = getLogger('playback-reporting');

interface PlayReportBody {
	Date: string;
	ItemId: string;
	PlayDuration: number;
}

interface PlayReportResultBody {
	Message?: string;
	Status: PlayReportResult['status'];
}

export class PlaybackReportingClient implements PlaybackReportingTransport {
	constructor(
		private readonly transport: HttpTransport,
		private readonly serverUrl: string,
		private readonly authHeader: string,
	) {}

	async reportPlay(
		trackId: string,
		startedAtIso: string,
		playDurationSeconds: number,
	): Promise<void> {
		let results: Array<PlayReportResult>;
		try {
			results = await this.reportPlays([
				{
					date: startedAtIso,
					itemId: trackId,
					playDurationSeconds,
				},
			]);
		} catch (error) {
			if (error === IntegrationErrors.PLUGIN_MISSING) {
				log.warn('play not reported, plugin missing', {
					startedAtIso,
					trackId,
				});
				return;
			}
			throw error;
		}

		const [result] = results;
		if (result?.status !== 'Added' && result?.status !== 'Skipped') {
			log.warn('play not reported', {
				message: result?.message,
				startedAtIso,
				status: result?.status,
				trackId,
			});
		}
	}

	async reportPlays(plays: Array<PlayReport>): Promise<Array<PlayReportResult>> {
		const body: Array<PlayReportBody> = plays.map((play) => ({
			Date: play.date,
			ItemId: play.itemId,
			PlayDuration: play.playDurationSeconds,
		}));
		const results = await this.postJson<Array<PlayReportResultBody>>(
			'/user_usage_stats/offline_activity',
			body,
		);
		return results.map((result) => ({
			message: result.Message,
			status: result.Status,
		}));
	}

	private async postJson<T>(path: string, body: unknown): Promise<T> {
		let response: HttpResponse;
		try {
			response = await this.transport.post(
				`${this.serverUrl}${path}`,
				new TextEncoder().encode(JSON.stringify(body)),
				{
					Accept: 'application/json',
					Authorization: this.authHeader,
					'Content-Type': 'application/json',
				},
			);
		} catch (error) {
			if (isErrorConst(error)) {
				throw error;
			}
			throw IntegrationErrors.UNREACHABLE.withDetail(String(error));
		}

		if (response.statusCode === 401) {
			throw IntegrationErrors.UNAUTHORIZED;
		}
		if (response.statusCode === 404) {
			throw IntegrationErrors.PLUGIN_MISSING;
		}
		if (response.statusCode < 200 || response.statusCode >= 300) {
			throw IntegrationErrors.REQUEST_FAILED.withDetail(String(response.statusCode));
		}

		try {
			return JSON.parse(new TextDecoder().decode(response.body)) as T;
		} catch {
			throw IntegrationErrors.WRONG_SERVICE;
		}
	}
}
