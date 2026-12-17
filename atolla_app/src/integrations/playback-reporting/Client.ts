import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type { PlayReport, PlayReportResult } from './Models';

interface PlayReportBody {
	Date: string;
	ItemId: string;
	PlayDuration: number;
}

interface PlayReportResultBody {
	Message?: string;
	Status: PlayReportResult['status'];
}

export class PlaybackReportingClient {
	constructor(
		private readonly transport: HttpTransport,
		private readonly serverUrl: string,
		private readonly authHeader: string,
		private readonly isLive: () => boolean,
	) {}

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
		if (!this.isLive()) {
			throw IntegrationErrors.OFFLINE;
		}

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
