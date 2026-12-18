import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AudioMuseVersion } from './Models';

export class AudioMuseClient {
	constructor(
		private readonly transport: HttpTransport,
		private readonly baseUrl: string,
		private readonly token: string,
	) {}

	version(): Promise<AudioMuseVersion> {
		return this.getJson<AudioMuseVersion>('/api/version');
	}

	private async getJson<T>(path: string): Promise<T> {
		let response: HttpResponse;
		try {
			response = await this.transport.get(`${this.baseUrl}${path}`, {
				Accept: 'application/json',
				Authorization: `Bearer ${this.token}`,
			});
		} catch (error) {
			if (isErrorConst(error)) {
				throw error;
			}
			throw IntegrationErrors.UNREACHABLE.withDetail(String(error));
		}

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
}
