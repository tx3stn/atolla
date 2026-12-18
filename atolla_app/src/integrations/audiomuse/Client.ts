import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { HttpResponse, HttpTransport, PendingRequest } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type {
	AudioMuseMatch,
	AudioMuseMatches,
	AudioMuseMixTrack,
	AudioMuseVersion,
} from './Models';
import type { AudioMuseTransport } from './Transport';

export class AudioMuseClient implements AudioMuseTransport {
	constructor(
		private readonly transport: HttpTransport,
		private readonly baseUrl: string,
		private readonly token: string,
		private readonly userId: () => string,
	) {}

	async forYouMix(limit: number): Promise<Array<string>> {
		const response = await this.post('/api/sonic_fingerprint/generate', {
			jellyfin_user_identifier: this.userId(),
			n: limit,
		});
		return readJson<Array<AudioMuseMixTrack>>(response).map((track) => track.item_id);
	}

	async searchDescription(query: string, limit: number): Promise<Array<AudioMuseMatch>> {
		const response = await this.post('/api/clap/search', {
			limit,
			query,
		});
		return readJson<AudioMuseMatches>(response).results ?? [];
	}

	async searchLyrics(query: string, limit: number): Promise<Array<AudioMuseMatch>> {
		const response = await this.post('/api/lyrics/search/text', {
			limit,
			query,
		});
		if (response.statusCode === 404) {
			return [];
		}
		return readJson<AudioMuseMatches>(response).results ?? [];
	}

	async version(): Promise<AudioMuseVersion> {
		return readJson<AudioMuseVersion>(await this.get('/api/version'));
	}

	private get(path: string): Promise<HttpResponse> {
		return this.send(() =>
			this.transport.get(`${this.baseUrl}${path}`, {
				Accept: 'application/json',
				Authorization: `Bearer ${this.token}`,
			}),
		);
	}

	private post(path: string, body: unknown): Promise<HttpResponse> {
		return this.send(() =>
			this.transport.post(
				`${this.baseUrl}${path}`,
				new TextEncoder().encode(JSON.stringify(body)),
				{
					Accept: 'application/json',
					Authorization: `Bearer ${this.token}`,
					'Content-Type': 'application/json',
				},
			),
		);
	}

	private async send(request: () => PendingRequest<HttpResponse>): Promise<HttpResponse> {
		try {
			return await request();
		} catch (error) {
			if (isErrorConst(error)) {
				throw error;
			}
			throw IntegrationErrors.UNREACHABLE.withDetail(String(error));
		}
	}
}

function readJson<T>(response: HttpResponse): T {
	if (response.statusCode === 401) {
		throw IntegrationErrors.UNAUTHORIZED;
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
